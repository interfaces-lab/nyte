import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ModelsProblem } from "@nyte-ai/sdk/server";
import { agentEnv, findExecutable, treeTag } from "../agents/find.ts";
import { underHold } from "../agents/hold.ts";
import { RpcError } from "../agents/rpc.ts";
import { checkpoints, continuesFrom, wholeChat } from "../agents/session.ts";
import type { Checkpoints } from "../agents/session.ts";
import { addedTools, serveTools, TOOLS_SERVER_NAME } from "../agents/tools.ts";
import type { AgentTools } from "../agents/tools.ts";
import { agentWriter } from "../agents/writer.ts";
import type { Link } from "../link.ts";
import type { AccountRef, Listed, ProviderEngine, SignIn } from "../providers/provider.ts";
import { refusesToolKinds } from "../providers/provider.ts";
import { RunFailure } from "../run-failure.ts";
import type { Turn } from "../turn.ts";
import { ACP_AGENTS } from "./agents.ts";
import type { AcpAgent } from "./agents.ts";
import { allowOption, AUTH_REQUIRED, connectAcp } from "./client.ts";
import type { AcpClient, McpServer, SessionSetup } from "./client.ts";
import { catalog, follow, selectModel, sessionView } from "./config.ts";
import { endedEarly, setupOptions, SETUP_TIMEOUT_MS, STOP_GRACE_MS, talk } from "./conversation.ts";
import type { Warm } from "./conversation.ts";
import { said, signInWith } from "./signin.ts";

const PROBE_TIMEOUT_MS = 60_000;

const WARM_IDLE_MS = 10 * 60_000;

export interface AcpEngineOptions {
  /** The worker's connection outside a run, for the session checkpoints. */
  readonly link?: Link;
  /** The environment agents are found and started in. The worker's own without it. */
  readonly env?: NodeJS.ProcessEnv;
  /** Takes one line about an agent. Lines go to stderr without it. */
  readonly log?: (line: string) => void;
  /** The agents to run, for a test. Antigravity and OpenCode without it. */
  readonly agents?: readonly AcpAgent[];
  /** How long an agent is kept for its chat's next turn; 0 closes it after each. Ten minutes without it. */
  readonly warmMs?: number;
  /** How long finding one agent may take. A minute without it. */
  readonly probeTimeoutMs?: number;
}

interface Found {
  readonly listed?: Listed;
  readonly problem?: string;
}

/** Runs the agents Nyte talks to over the Agent Client Protocol. */
export function acpEngine(options: AcpEngineOptions = {}): ProviderEngine {
  const env = options.env ?? process.env;
  const log = options.log ?? ((line: string) => console.error(line));
  const agents = options.agents ?? ACP_AGENTS;
  const warmMs = options.warmMs ?? WARM_IDLE_MS;
  const probeTimeoutMs = options.probeTimeoutMs ?? PROBE_TIMEOUT_MS;
  const found = new Map<string, Found>();
  const looks = new Map<string, Promise<void>>();
  const watchers = new Set<() => void>();
  const warms = new Map<string, Warm>();

  const findAgent = (provider: string | undefined): AcpAgent => {
    const agent = agents.find((known) => known.id === provider);

    if (agent === undefined) throw new Error(`The ACP engine has no agent ${provider}.`);

    return agent;
  };

  const buildLaunch = (agent: AcpAgent, command: string, cwd: string, tree?: string) => ({
    name: agent.name,
    command,
    args: agent.args,
    cwd,
    env: agentEnv(env, tree === undefined ? agent.env : { ...agent.env, NYTE_TREE: tree }),
  });

  const connect = (
    agent: AcpAgent,
    command: string,
    cwd: string,
    extra: {
      readonly tree?: string;
      readonly terminalAuth?: boolean;
      readonly signal?: AbortSignal;
    },
  ): Promise<AcpClient> =>
    connectAcp({
      name: agent.name,
      command: buildLaunch(agent, command, cwd, extra.tree),
      timeoutMs: SETUP_TIMEOUT_MS,
      terminalAuth: extra.terminalAuth,
      signal: extra.signal,
    });

  const installed = (agent: AcpAgent): string => {
    const command = findExecutable(agent.command, env);

    if (command === undefined) throw new Error(notInstalled(agent));

    return command;
  };

  const record = (agent: AcpAgent, next: Found): void => {
    const before = JSON.stringify(found.get(agent.id) ?? {});

    found.set(agent.id, next);
    if (JSON.stringify(next) !== before) for (const changed of watchers) changed();
  };

  const probe = async (agent: AcpAgent, signal: AbortSignal): Promise<Found> => {
    const command = findExecutable(agent.command, env);

    if (command === undefined) {
      log(`${agent.name} isn't installed here: no ${agent.command} was found.`);

      return {};
    }

    const deadline = AbortSignal.any([signal, AbortSignal.timeout(probeTimeoutMs)]);
    const cwd = mkdtempSync(path.join(os.tmpdir(), "nyte-acp-"));
    let client: AcpClient | undefined;

    try {
      client = await connectAcp({
        name: agent.name,
        command: buildLaunch(agent, command, cwd),
        timeoutMs: probeTimeoutMs,
        signal: deadline,
      });

      return await lookInside(agent, client, cwd, deadline);
    } catch (error) {
      if (client !== undefined && needsSignIn(error)) {
        return { listed: await signedOut(agent, client) };
      }

      const problem =
        client === undefined
          ? `${agent.name} is installed, but \`${[agent.command, ...agent.args].join(" ")}\` doesn't start: ${said(error)}`
          : `${agent.name} started, but its models couldn't be read: ${said(error)}`;

      log(problem);

      return { problem };
    } finally {
      await client?.kill();
      rmSync(cwd, { recursive: true, force: true });
    }
  };

  const lookInside = async (
    agent: AcpAgent,
    client: AcpClient,
    cwd: string,
    deadline: AbortSignal,
  ): Promise<Found> => {
    const { id, setup } = await client.newSession(cwd, [], { signal: deadline });
    const view = sessionView(setup);
    const stop = client.listen(id, {
      update: (update) => follow(view, update),
      permission: async (request) => allowOption(request.options),
    });

    try {
      const steering = agent.steering?.(client.info);
      const models = await catalog(
        client,
        id,
        view,
        {
          ...(client.info.images ? { images: true } : {}),
          ...(steering === undefined ? {} : { steer: true }),
        },
        deadline,
      );

      if (deadline.aborted) log(`${agent.name} took too long to list its models' thinking levels.`);

      return {
        listed: {
          id: agent.id,
          name: agent.name,
          configured: true,
          sign_in: [],
          accounts: await readAccounts(client),
          models,
        },
      };
    } finally {
      stop();
      await forget(client, id);
    }
  };

  const signedOut = async (agent: AcpAgent, client: AcpClient): Promise<Listed> => ({
    id: agent.id,
    name: agent.name,
    configured: false,
    sign_in: [{ method: "agent", name: `Sign in with ${agent.name}` }],
    accounts: await readAccounts(client),
    models: [],
  });

  const look = (agent: AcpAgent, signal: AbortSignal, after = false): Promise<void> => {
    const going = looks.get(agent.id);

    if (going !== undefined && !after) return going;

    const next = (going ?? Promise.resolve()).then(async () => {
      const seen = await probe(agent, signal);

      if (!signal.aborted) record(agent, seen);
    });

    looks.set(agent.id, next);
    next
      .finally(() => {
        if (looks.get(agent.id) === next) looks.delete(agent.id);
      })
      .catch(() => undefined);

    return next;
  };

  const dropWarm = async (key: string): Promise<void> => {
    const warm = warms.get(key);

    if (warm === undefined) return;
    warms.delete(key);
    clearTimeout(warm.idle);
    await Promise.allSettled([warm.client.kill(), warm.tools?.close()]);
  };

  const dropAgent = async (agent: AcpAgent): Promise<void> => {
    const keys = [...warms.keys()].filter((key) => key.startsWith(`${agent.id}/`));

    await Promise.all(keys.map((key) => dropWarm(key)));
  };

  const keepWarm = (key: string, warm: Warm): void => {
    if (warmMs <= 0) {
      void dropWarm(key);

      return;
    }

    clearTimeout(warm.idle);
    warm.idle = setTimeout(() => void dropWarm(key), warmMs);
    warm.idle.unref();
  };

  const openSession = async (
    agent: AcpAgent,
    turn: Turn,
    cwd: string,
    tree: string,
    store: Checkpoints,
    stopping: AbortSignal,
  ): Promise<{ readonly warm: Warm; readonly fresh: boolean }> => {
    const command = installed(agent);
    const client = await connect(agent, command, cwd, { tree, signal: stopping });
    let tools: AgentTools | undefined;

    try {
      tools = client.info.mcpHttp ? await serveTools(await turn.tools()) : undefined;
      const offered = tools?.offered === true ? tools : undefined;

      if (tools !== undefined && offered === undefined) await tools.close();
      const mcpServers: McpServer[] =
        offered === undefined
          ? []
          : [
              {
                type: "http",
                name: TOOLS_SERVER_NAME,
                url: offered.url,
                headers: [{ name: "Authorization", value: `Bearer ${offered.token}` }],
              },
            ];
      const nyteTools = new Set(
        offered === undefined ? [] : addedTools(await turn.tools()).map((tool) => tool.name),
      );
      const kept = await store.read(turn.chat.id, stopping);
      const callOptions = { signal: stopping, timeoutMs: SETUP_TIMEOUT_MS };
      const warmSession = (session: string, setup: SessionSetup): Warm => ({
        client,
        session,
        cwd,
        view: sessionView(setup),
        steering: agent.steering?.(client.info),
        tools: offered,
        nyteTools,
      });

      if (
        kept !== undefined &&
        kept.broken !== true &&
        kept.cwd === cwd &&
        continuesFrom(turn, kept.lastEntry) &&
        (client.info.resume || client.info.load)
      ) {
        try {
          // WARNING: `session/load` replays the history as updates. No handler is listening yet, so they are dropped.
          const setup = client.info.resume
            ? await client.resumeSession(kept.session, cwd, mcpServers, callOptions)
            : await client.loadSession(kept.session, cwd, mcpServers, callOptions);
          const warm = warmSession(kept.session, setup);

          warm.lastEntry = kept.lastEntry;

          return { warm, fresh: false };
        } catch (error) {
          if (stopping.aborted || needsSignIn(error)) throw error;
          log(
            `${agent.name} couldn't resume ${kept.session}, so a new session replays the chat: ${said(error)}`,
          );
        }
      }

      const { id, setup } = await client.newSession(cwd, mcpServers, callOptions);

      return { warm: warmSession(id, setup), fresh: true };
    } catch (error) {
      await Promise.allSettled([client.kill(), tools?.close()]);

      throw error;
    }
  };

  const signInFailure = (agent: AcpAgent): RunFailure => {
    const current = found.get(agent.id);

    if (current?.listed !== undefined && current.listed.configured) {
      record(agent, {
        listed: { ...current.listed, configured: false, models: [], sign_in: signInMethods(agent) },
      });
    }

    return new RunFailure(
      "auth",
      `${agent.name} isn't signed in. Choose Sign in with ${agent.name} in the models settings, then send again.`,
    );
  };

  const converse = async (
    agent: AcpAgent,
    turn: Turn,
    tree: string,
    stopping: AbortSignal,
  ): Promise<void> => {
    const chat = turn.chat.id;
    const key = `${agent.id}/${chat}`;
    const cwd = turn.chat.folder ?? os.homedir();
    const store = checkpoints(options.link, agent.id);
    let warm = warms.get(key);

    if (
      warm !== undefined &&
      (warm.client.process.gone || warm.cwd !== cwd || !continuesFrom(turn, warm.lastEntry))
    ) {
      await dropWarm(key);
      warm = undefined;
    }

    let fresh = false;

    if (warm === undefined) {
      try {
        ({ warm, fresh } = await openSession(agent, turn, cwd, tree, store, stopping));
      } catch (error) {
        if (stopping.aborted) return;
        if (needsSignIn(error)) throw signInFailure(agent);

        throw error;
      }

      warms.set(key, warm);
    }

    clearTimeout(warm.idle);
    const writer = agentWriter(turn);
    const conversation = await talk(agent, turn, warm, writer, stopping, fresh);
    const lastEntry = turn.lastEntry();

    if (conversation.prompted && (stopping.aborted || conversation.failed !== undefined)) {
      await store.write(chat, {
        session: warm.session,
        cwd,
        lastEntry: warm.lastEntry,
        broken: true,
      });
    }

    if (stopping.aborted || conversation.failed !== undefined) {
      await dropWarm(key);
      if (stopping.aborted) return;
      if (needsSignIn(conversation.failed)) throw signInFailure(agent);

      throw conversation.failed instanceof Error
        ? conversation.failed
        : new Error(`${agent.name} failed the turn.`, { cause: conversation.failed });
    }

    warm.lastEntry = lastEntry;
    await store.write(chat, { session: warm.session, cwd, lastEntry });
    keepWarm(key, warm);
    const ended = endedEarly(agent, conversation.results);

    if (ended !== undefined) throw ended;
  };

  const compact = async (
    agent: AcpAgent,
    turn: Turn,
    tree: string,
    stopping: AbortSignal,
  ): Promise<void> => {
    const chat = turn.chat.id;
    const cwd = turn.chat.folder ?? os.homedir();
    const store = checkpoints(options.link, agent.id);
    const client = await connect(agent, installed(agent), cwd, { tree, signal: stopping });
    let session: string | undefined;

    try {
      const opened = await client
        .newSession(cwd, [], setupOptions(stopping))
        .catch((error: unknown) => {
          throw needsSignIn(error) ? signInFailure(agent) : error;
        });

      session = opened.id;
      const view = sessionView(opened.setup);

      await selectModel(client, session, view, turn.model?.id ?? "", setupOptions(stopping));
      const writer = agentWriter(turn);
      const listening = client.listen(session, {
        update(update) {
          if (update.type === "text") writer.text(update.text);
          else if (update.type === "thinking") writer.thinking(update.text);
        },
        permission: async (request) => allowOption(request.options),
      });
      const opening = session;
      const stop = (): void => {
        void client.cancel(opening).catch(() => undefined);
        setTimeout(() => void client.kill(), STOP_GRACE_MS).unref();
      };

      stopping.addEventListener("abort", stop, { once: true });

      try {
        await client.prompt(session, [{ type: "text", text: compactionPrompt(turn) }]);
      } finally {
        stopping.removeEventListener("abort", stop);
        listening();
      }

      if (stopping.aborted) return;
      const summary = writer.takeText().trim();

      if (summary === "") {
        throw new Error(
          `${agent.name} answered with no summary, so the chat wasn't compacted. Try again.`,
        );
      }

      await turn.compact(summary);
      const kept = await store.read(chat);

      if (kept !== undefined) await store.write(chat, { ...kept, broken: true });
      await dropWarm(`${agent.id}/${chat}`);
    } catch (error) {
      if (stopping.aborted) return;

      throw error;
    } finally {
      if (session !== undefined && !client.process.gone) await forget(client, session);
      await client.kill();
    }
  };

  return {
    kind: "acp",
    name: "acp",

    owns: (id) => agents.some((agent) => agent.id === id),

    list() {
      const providers: Listed[] = [];
      const problems: ModelsProblem[] = [];

      for (const agent of agents) {
        const seen = found.get(agent.id);

        if (seen?.listed !== undefined) providers.push(seen.listed);
        if (seen?.problem !== undefined) {
          problems.push({ provider: agent.id, message: seen.problem });
        }
      }

      return { providers, problems };
    },

    watch(changed) {
      watchers.add(changed);

      return () => {
        watchers.delete(changed);
      };
    },

    async refresh(signal) {
      await Promise.all(agents.map((agent) => look(agent, signal)));
    },

    async signIn(request: SignIn) {
      const agent = findAgent(request.provider);
      const command = installed(agent);
      const cwd = os.homedir();
      const client = await connect(agent, command, cwd, {
        terminalAuth: true,
        signal: request.signal,
      });

      try {
        await signInWith(agent, client, buildLaunch(agent, command, cwd), request);
      } finally {
        await client.kill();
      }

      await dropAgent(agent);
      await look(agent, request.signal, true);

      if (found.get(agent.id)?.listed?.configured !== true) {
        throw new Error(
          `${agent.name} took the sign-in, but a new ${agent.name} process still asks for one: that way of signing in lasts only as long as one process. Choose another way to sign in.`,
        );
      }
    },

    async removeAccount(account: AccountRef, signal: AbortSignal) {
      const agent = findAgent(account.provider);
      const client = await connect(agent, installed(agent), os.homedir(), { signal });

      try {
        if (!client.info.logout) {
          throw new Error(
            `${agent.name} can't sign out through Nyte. Sign out inside ${agent.name} itself, then refresh the models.`,
          );
        }

        await client.logout({ signal, timeoutMs: SETUP_TIMEOUT_MS });
      } finally {
        await client.kill();
      }

      await dropAgent(agent);
      await look(agent, signal, true);
    },

    async run(turn, claim) {
      const agent = findAgent(turn.model?.provider);
      const refused = refusesToolKinds(turn, agent.name);

      if (refused !== undefined) throw new Error(refused);
      const listed = found.get(agent.id)?.listed;

      if (listed === undefined) throw new Error(notInstalled(agent));
      if (!listed.configured) throw signInFailure(agent);
      const tree = treeTag(`${agent.id}-${turn.chat.id}`, env);

      await underHold(turn, claim, tree, (stopping) =>
        turn.compaction === undefined
          ? converse(agent, turn, tree, stopping)
          : compact(agent, turn, tree, stopping),
      );
    },

    async close() {
      await Promise.all([...warms.keys()].map((key) => dropWarm(key)));
    },
  };
}

function signInMethods(agent: AcpAgent): Listed["sign_in"] {
  return [{ method: "agent", name: `Sign in with ${agent.name}` }];
}

function notInstalled(agent: AcpAgent): string {
  return `${agent.name} isn't installed on this computer, or \`${[agent.command, ...agent.args].join(" ")}\` doesn't start. Install ${agent.name}, then refresh the models.`;
}

function needsSignIn(error: unknown): boolean {
  return error instanceof RpcError && error.code === AUTH_REQUIRED;
}

async function readAccounts(client: AcpClient): Promise<Listed["accounts"]> {
  if (!client.info.authStatus) return [];

  try {
    const status = await client.authStatus({ timeoutMs: SETUP_TIMEOUT_MS });

    return status.accounts.map((account) => ({
      id: account.email ?? account.label,
      label: account.email ?? account.label,
      method: "agent",
      active: account.active,
    }));
  } catch {
    return [];
  }
}

async function forget(client: AcpClient, session: string): Promise<void> {
  const options = { timeoutMs: 5000 };

  if (client.info.close) await client.closeSession(session, options).catch(() => undefined);
  if (client.info.delete) await client.deleteSession(session, options).catch(() => undefined);
}

function compactionPrompt(turn: Turn): string {
  const chat = wholeChat(turn);
  const instructions = turn.compaction?.instructions?.trim();

  return [
    "Summarize the conversation below so that it can go on from your summary alone. Keep the goals, decisions, facts, file paths, open questions and next steps. Don't use any tools. Reply with the summary only.",
    ...(instructions === undefined || instructions === ""
      ? []
      : [`What to keep or focus on: ${instructions}`]),
    chat,
  ].join("\n\n");
}
