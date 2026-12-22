import type { Connection } from "@nyte-ai/sdk/connect";
import type { AppWork } from "@nyte-ai/sdk/server";
import { basename } from "node:path";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import type { ShellServerUpdate, ShellServerWait } from "../../shared/bridge-contract.ts";
import { compareVersions } from "../../shared/versions.ts";
import type { ServerStatus } from "../server-process.ts";

const CHECK_MS = 5000;
const CLEAR_CHECKS = 2;
const ANSWER_MS = 15000;
const RETRY_MS = 60_000;

/** How the app's update reaches the server, as {@link serverUpdate} needs it. */
export interface ServerUpdatePorts {
  /** Returns the build of the server that answers now, or `undefined` while none does. */
  readonly running: () => string | undefined;
  /** Reads what a restart would lose, or `undefined` when the server can't say. */
  readonly work: () => Promise<readonly ShellServerWait[] | undefined>;
  /**
   * Restarts the server on this app's build and reloads the windows, unless the server refuses
   * because something would be lost. Resolves to whether it restarted.
   */
  readonly restartIfSafe: () => Promise<boolean>;
  /** Restarts the server on this app's build and reloads the windows, whatever that loses. */
  readonly restart: () => Promise<void>;
  /**
   * What the windows would lose as they reload. `launching` is true just after the app opened, when
   * a window that hasn't spoken yet has nothing to lose.
   */
  readonly windows: (launching: boolean) => readonly ShellServerWait[];
  /** Whether Nyte is the app in front. */
  readonly inFront: () => boolean;
  /** Hears each new state. */
  readonly changed: (update: ShellServerUpdate) => void;
}

/** Moves the server onto the app's build after the app updated. */
export interface ServerUpdate {
  /** Returns where the update stands. */
  state(): ShellServerUpdate;
  /**
   * Takes up the update for the server the app found at launch. It restarts that server now when
   * nothing would be lost, and otherwise watches for a moment when nothing is. It leaves alone a
   * server on the app's build, a newer one, and one that something else replaces later on.
   */
  begin(found: ServerStatus, installedVersion: string): Promise<void>;
  /** Restarts the server at once, whatever that loses. */
  restart(): Promise<void>;
  /** Stops watching. */
  stop(): void;
}

const CURRENT: ShellServerUpdate = { kind: "current" };

/** Creates the update. It does nothing until {@link ServerUpdate.begin}. */
export function serverUpdate(ports: ServerUpdatePorts): ServerUpdate {
  let state = CURRENT;
  let replaced: string | undefined;
  let clear = 0;
  let busy = false;
  let notBefore = 0;
  let timer: NodeJS.Timeout | undefined;

  const publish = (next: ShellServerUpdate): void => {
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    ports.changed(next);
  };

  const end = (): void => {
    clearInterval(timer);
    timer = undefined;
    replaced = undefined;
    publish(CURRENT);
  };

  const restartIfSafe = async (): Promise<void> => {
    const before = state;

    publish({ kind: "restarting" });

    try {
      if (await ports.restartIfSafe()) {
        end();

        return;
      }
    } catch (cause) {
      console.error("Couldn't restart the Nyte server on this app's build", cause);
    }
    notBefore = Date.now() + RETRY_MS;
    publish(before.kind === "waiting" ? before : { kind: "waiting", on: [{ kind: "unknown" }] });
  };

  const check = async (launching: boolean): Promise<void> => {
    const running = ports.running();

    if (!launching && running === undefined) return;
    if (running !== undefined && running !== replaced) {
      end();

      return;
    }
    const work = await ports.work();
    const lost =
      work === undefined ? [{ kind: "unknown" } as const] : [...work, ...ports.windows(launching)];

    if (lost.length > 0) {
      clear = 0;
      publish({ kind: "waiting", on: lost });

      return;
    }

    if (!launching) {
      const inFront = ports.inFront();

      clear = inFront ? 0 : clear + 1;

      if (clear < CLEAR_CHECKS) {
        publish({ kind: "waiting", on: [{ kind: "in_front" }] });

        return;
      }
    }
    if (Date.now() < notBefore) return;
    clear = 0;
    await restartIfSafe();
  };

  const guarded = async (launching: boolean): Promise<void> => {
    if (busy || replaced === undefined) return;
    busy = true;

    try {
      await check(launching);
    } catch (cause) {
      console.error("Couldn't finish updating the Nyte server", cause);
    } finally {
      busy = false;
    }
  };

  return {
    state: () => state,
    async begin(found, installedVersion) {
      if (timer !== undefined || found.state !== "running" || found.build === found.thisBuild) {
        return;
      }
      // WARNING: an older server on a newer one's store is a downgrade, so only the person can ask for it.
      if ((compareVersions(found.version ?? "", installedVersion) ?? 0) > 0) return;
      replaced = found.build;
      if (replaced === undefined) return;
      timer = setInterval(() => void guarded(false), CHECK_MS);
      timer.unref();
      await guarded(true);
    },
    async restart() {
      const before = state;

      if (before.kind === "waiting") publish({ kind: "restarting" });
      busy = true;

      try {
        await ports.restart();
        end();
      } catch (cause) {
        publish(before);

        throw cause;
      } finally {
        busy = false;
      }
    },
    stop() {
      clearInterval(timer);
      timer = undefined;
    },
  };
}

const reportsFiles = Compile(
  Type.Object({ documents: Type.Array(Type.Object({ path: Type.String() })) }),
);

/**
 * Turns what `server.work` answers into what a restart would lose. Returns `undefined` for a server
 * that doesn't report its unsaved files, because it can't promise there are none.
 */
export function serverWaits(work: AppWork): readonly ShellServerWait[] | undefined {
  if (!reportsFiles.Check(work)) return undefined;
  const chats = new Map<string, Set<string>>();

  for (const run of work.runs) {
    if (run.fate === "resumes") continue;
    const agent = run.fate === "fails" ? (run.model?.provider ?? "") : "";

    chats.set(agent, (chats.get(agent) ?? new Set()).add(run.chat));
  }

  return [
    ...work.documents.map(({ path }) => ({ kind: "file", name: basename(path) }) as const),
    ...[...chats].map(([provider, ids]) => ({
      kind: "chats" as const,
      count: ids.size,
      ...(provider === "" ? {} : { provider }),
    })),
    ...work.terminals
      .filter((terminal) => terminal.resumes !== true)
      .map(({ name }) => ({ kind: "terminal", name }) as const),
  ];
}

/** Reads {@link serverWaits} over `connection`. A server that can't answer reads as `undefined`. */
export async function readServerWaits(
  connection: Connection,
): Promise<readonly ShellServerWait[] | undefined> {
  return connection
    .call("server.work", {}, { signal: AbortSignal.timeout(ANSWER_MS) })
    .then(serverWaits, () => undefined);
}
