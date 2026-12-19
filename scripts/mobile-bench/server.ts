import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Standalone benchmark script run directly under Node outside workspace packages.
import type { IdChat, IdEntry, IdRun, Server } from "../../packages/sdk/src/server/client.ts";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Standalone benchmark script run directly under Node outside workspace packages.
import { dial } from "../../packages/sdk/src/server/node.ts";
import { newEntryId, sleep } from "./phone.ts";

/** A chat the bench server was seeded with. */
export interface SeededChat {
  readonly id: IdChat;
  /** How many turns it has. */
  readonly turns: number;
}

/** The bench server's totals since it started. */
export interface ServerStats {
  /** CPU time used, in microseconds. */
  readonly cpuUs: number;
  /** Bytes allocated. */
  readonly totalAlloc: number;
}

/** The mobile bench's server, built from server/bench/mobile. */
export interface BenchServer {
  /** The owner's socket, which the phone dials. */
  readonly nyteSocket: string;
  /** The engine's socket, which the bench claims runs on. */
  readonly engineSocket: string;
  readonly chats: readonly SeededChat[];
  /** The server's CPU time and allocations so far. */
  stats(): Promise<ServerStats>;
  /** Stops the server and waits for it to exit. */
  stop(): Promise<void>;
}

/**
 * Builds server/bench/mobile into `dir` and runs it on a home there, which it seeds before it
 * serves with chats of 20, 200 and 2,000 turns, and 30 background chats of two turns each so
 * `chats.watch` has a list to send. Only the three bench chats come back in `chats`.
 */
export async function startServer(dir: string): Promise<BenchServer> {
  const bin = join(dir, "mobile-bench");
  const home = join(dir, "home");
  execFileSync(
    "sh",
    ["scripts/vt.sh", "go", "build", "-tags=ts_omit_peerapiserver", `-o=${bin}`, "./bench/mobile"],
    { cwd: join(import.meta.dirname, "../../server"), stdio: "inherit" },
  );

  const child = spawn(bin, ["--home", home], { stdio: ["ignore", "pipe", "inherit"] });
  const exited = once(child, "exit");
  process.once("exit", () => child.kill("SIGKILL"));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const line = async (): Promise<string> => {
    const next = await lines.next();
    if (next.done === true) throw new Error("the bench server exited");
    return next.value;
  };

  const seeded: Record<string, IdChat> = JSON.parse(await line());
  const nyteSocket = join(home, "server", "nyte.sock");
  for (;;) {
    const probe = dial(nyteSocket);
    try {
      await probe.call("server.version", {});
      break;
    } catch {
      await sleep(25);
    } finally {
      probe.close();
    }
  }

  return {
    nyteSocket,
    engineSocket: join(home, "server", "engine.sock"),
    chats: Object.entries(seeded).map(([turns, id]) => ({ id, turns: Number(turns) })),
    async stats() {
      child.kill("SIGUSR1");
      return JSON.parse(await line());
    },
    async stop() {
      child.kill("SIGTERM");
      await exited;
    },
  };
}

/**
 * Sends a turn to `chat` and claims its run on the engine socket, as the engine would. The
 * returned `engine` writes the run's output. Call `release` to finish the run and close the
 * connection.
 */
export async function claimLiveRun(
  server: BenchServer,
  chat: IdChat,
): Promise<{
  readonly engine: Server;
  readonly runId: IdRun;
  readonly turnId: IdEntry;
  release(): Promise<void>;
}> {
  const owner = dial(server.nyteSocket);
  const engine = dial(server.engineSocket);
  const claimAbort = new AbortController();
  const claims = engine
    .watch("runs.claim", { wait: true }, { signal: claimAbort.signal })
    [Symbol.asyncIterator]();

  const turnId = newEntryId();
  await owner.call("chats.send", {
    chat,
    id: turnId,
    text: "Stream benchmark prompt: analyze and implement the optimizations.",
  });
  owner.close();

  const claimed = await claims.next();
  if (claimed.done === true) throw new Error("runs.claim ended without claiming the run");
  const runId = claimed.value.run.id;

  return {
    engine,
    runId,
    turnId,
    async release() {
      await engine.call("runs.finish", { run: runId }).catch(() => undefined);
      claimAbort.abort();
      await claims.return?.().catch(() => undefined);
      engine.close();
    },
  };
}
