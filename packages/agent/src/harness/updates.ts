import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { agentEnv, findExecutable } from "../agents/find.ts";
import type { Link } from "../link.ts";
import { errorMessage, parseJson, record, untilAborted } from "../read.ts";
import { findInstallation, readVersion, runTool } from "./installation.ts";
import type { AgentCli, Installation } from "./installation.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const SWEEP_EVERY_MS = 15 * MINUTE_MS;
const DRAIN_MS = 5000;
const COMMAND_MS = 15 * MINUTE_MS;
const MAX_ATTEMPTS = 2;
const RELEASES_BLOB = "agents/updates";

export interface UpdatableAgent {
  readonly id: string;
  readonly name: string;
  readonly cli?: AgentCli;
  /** The copy Nyte installs itself, for an agent that isn't a command on the PATH. */
  readonly copy?: AgentCopy;
}

/** A copy of an agent that Nyte installs and updates itself. */
export interface AgentCopy {
  /** The version installed, or nothing before Nyte installed it. */
  version(): string | undefined;
  readonly command: string;
  latest(signal: AbortSignal): Promise<string | undefined>;
  install(signal: AbortSignal): Promise<void>;
}

interface LocatedUpdate {
  readonly command: string;
  readonly latest: Installation["latest"];
  readonly run?: () => Promise<string | undefined>;
}

export interface AgentUpdatesOptions {
  readonly agents: readonly UpdatableAgent[];
  readonly env: NodeJS.ProcessEnv;
  readonly link?: Link;
  readonly signal: AbortSignal;
  readonly log: (line: string) => void;
  /** Whether an agent does work that belongs to no run. */
  working(agent?: string): boolean;
  /** Closes the agent's idle processes, which run the old version. */
  release(agent: string): Promise<void>;
  /** The agent was replaced, so what it offers may differ. */
  replaced(agent: string): Promise<unknown>;
  changed(): void;
  readonly find?: typeof findInstallation;
  readonly now?: () => number;
  readonly drainMs?: number;
}

type AgentStatus = Pick<ModelsProvider, "version" | "update">;

/**
 * Keeps the version of each agent on this computer and updates it. Work that needs an agent goes
 * through `use`, so the agent isn't replaced under it. Once `automatic` is on, `sweep` installs a
 * release that has been out for a day while no agent is used.
 */
export function createAgentUpdates(options: AgentUpdatesOptions) {
  const { link, log, signal, find = findInstallation, now = Date.now } = options;
  const env = agentEnv(options.env);
  const statuses = new Map<string, AgentStatus>();
  const lookups = new Map<string, { readonly version?: string; readonly until: number }>();
  const uses = new Set<{ readonly agent: string; readonly work: Promise<unknown> }>();
  const replacing = new Map<string, Promise<void>>();
  const going = new Map<string, Promise<string | undefined>>();
  let queue: Promise<unknown> = Promise.resolve();
  let automatic = false;

  const tell = (agent: string, status: AgentStatus): void => {
    if (isDeepStrictEqual(statuses.get(agent), status)) return;
    statuses.set(agent, status);
    options.changed();
  };

  const say = (agent: string, state: "waiting" | "running" | "failed", message: string): void => {
    const { version, update } = statuses.get(agent) ?? {};

    if (update !== undefined) tell(agent, { version, update: { ...update, state, message } });
  };

  const locate = async ({
    cli,
    copy,
  }: UpdatableAgent): Promise<
    { readonly version: string; readonly found: LocatedUpdate | undefined } | undefined
  > => {
    if (copy !== undefined) {
      const version = copy.version();

      return version === undefined
        ? undefined
        : {
            version,
            found: {
              command: copy.command,
              latest: (lookup) => copy.latest(lookup),
              run: () =>
                copy.install(AbortSignal.timeout(COMMAND_MS)).then(
                  () => undefined,
                  (error: unknown) => errorMessage(error),
                ),
            },
          };
    }
    const launcher = cli && findExecutable(cli.command, env);
    const version = launcher && (await readVersion(launcher, env, signal));

    if (cli === undefined || launcher === undefined || version === undefined) return undefined;
    const found = await find(cli, launcher, env, signal);
    const run = found?.run;

    return {
      version,
      found:
        found === undefined
          ? undefined
          : {
              command: found.command,
              latest: (lookup) => found.latest(lookup),
              ...(run === undefined
                ? {}
                : {
                    run: async () =>
                      (await runTool(run.file, run.args, run.env, { timeout: COMMAND_MS })).error,
                  }),
            },
    };
  };

  const look = async (agent: UpdatableAgent, fresh = false): Promise<LocatedUpdate | undefined> => {
    const { id } = agent;
    const located = await locate(agent);

    if (located === undefined) return undefined;
    const { version, found } = located;
    let lookup = lookups.get(id);

    if (found !== undefined && (fresh || lookup === undefined || lookup.until <= now())) {
      const latest = await found.latest(signal);

      lookup = {
        version: latest ?? lookup?.version,
        until: now() + (latest === undefined ? MINUTE_MS : HOUR_MS),
      };
      lookups.set(id, lookup);
    }
    signal.throwIfAborted();
    const latest = lookup?.version;
    const last = statuses.get(id)?.update;

    tell(id, {
      version,
      update:
        found === undefined ||
        latest === undefined ||
        version.localeCompare(latest, "en", { numeric: true }) >= 0
          ? undefined
          : {
              ...(last?.latest === latest ? last : {}),
              latest,
              command: found.command,
              runs: found.run !== undefined,
            },
    });

    return found;
  };

  const install = async (agent: UpdatableAgent): Promise<string | undefined> => {
    const { id, name } = agent;

    say(id, "running", "Checking for the latest version");
    const found = await look(agent, true);

    if (statuses.get(id)?.update === undefined) return statuses.get(id)?.version;
    if (found?.run === undefined) throw new Error(`Nyte can't update this copy of ${name}.`);
    const { command, run } = found;
    const replaced = Promise.withResolvers<void>();

    say(id, "running", "Waiting for chats to finish");
    replacing.set(id, replaced.promise);

    try {
      await Promise.race([
        Promise.allSettled([...uses].filter((use) => use.agent === id).map(({ work }) => work)),
        sleep(options.drainMs ?? DRAIN_MS, undefined, { ref: false }),
      ]);
      if ([...uses].some((use) => use.agent === id) || options.working(id)) {
        throw new Error(`Chats are using ${name}. Finish or stop them, then try again.`);
      }
      await options.release(id);
      say(id, "running", `Running ${command}`);
      const error = await run();

      if (error !== undefined) throw new Error(`${command} didn't work: ${error}`);
      if ((await look(agent)) === undefined || statuses.get(id)?.update !== undefined) {
        throw new Error(`${command} finished, but ${name} wasn't updated.`);
      }
    } finally {
      replacing.delete(id);
      replaced.resolve();
    }
    await options.replaced(id);

    return statuses.get(id)?.version;
  };

  const update = (agent: UpdatableAgent): Promise<string | undefined> => {
    const running = going.get(agent.id);

    if (running !== undefined) return running;
    if (going.size > 0) say(agent.id, "waiting", "Waiting for another update to finish");
    const updated = queue
      .then(() => install(agent))
      .catch((error: unknown) => {
        log(`${agent.name} wasn't updated: ${errorMessage(error)}`);
        say(agent.id, "failed", errorMessage(error));

        return undefined;
      })
      .finally(() => going.delete(agent.id));

    going.set(agent.id, updated);
    queue = updated;

    return updated;
  };

  const sweep = async (): Promise<void> => {
    const server = await link?.server(signal);

    for (const agent of options.agents) {
      if (server === undefined || !automatic || uses.size > 0 || options.working()) return;
      await look(agent, true);
      const available = statuses.get(agent.id)?.update;

      if (available?.runs !== true) continue;
      const { latest } = available;
      const { value } = await server.call("blobs.read", { name: RELEASES_BLOB });
      const releases = parseJson(value ?? "") ?? {};
      const kept = record(releases[agent.id]);
      let attempts = 0;

      if (kept?.["version"] === latest) {
        attempts = Number(kept["attempts"]);
        if (now() < Number(kept["installAt"]) || attempts >= MAX_ATTEMPTS) continue;
        await update(agent);
        attempts += 1;
      }
      releases[agent.id] = { version: latest, installAt: now() + DAY_MS, attempts };
      await server.call("blobs.write", { name: RELEASES_BLOB, value: JSON.stringify(releases) });
    }
  };

  const timer = setInterval(() => {
    sweep().catch((error: unknown) => log(`agents weren't updated: ${errorMessage(error)}`));
  }, SWEEP_EVERY_MS).unref();

  signal.addEventListener("abort", () => clearInterval(timer), { once: true });

  return {
    status: (agent: string) => statuses.get(agent),
    update,
    sweep,

    async check(agent: UpdatableAgent): Promise<void> {
      if (!going.has(agent.id)) await look(agent);
    },

    async use<T>(agent: string, stop: AbortSignal, work: () => Promise<T>): Promise<T> {
      await untilAborted(replacing.get(agent) ?? Promise.resolve(), stop);
      const use = { agent, work: work() };

      uses.add(use);

      try {
        return await use.work;
      } finally {
        uses.delete(use);
      }
    },

    automatic(on: boolean): void {
      automatic = on;
    },
  };
}
