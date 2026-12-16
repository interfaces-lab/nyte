import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Standalone benchmark script run directly under Node outside workspace packages.
import type { IdChat, IdEntry, IdRun, Server } from "../../packages/sdk/src/server/client.ts";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Standalone benchmark script run directly under Node outside workspace packages.
import { dial as dialLocal } from "../../packages/sdk/src/server/node.ts";
import { newEntryId, sleep } from "./phone.ts";

export interface SeededChat {
  readonly id: IdChat;
  readonly lastTurn: IdEntry;
  readonly turns: number;
}

export interface SeedOutput {
  readonly chats: Record<string, SeededChat>;
}

export interface ServerStats {
  readonly cpuUs: number;
  readonly totalAlloc: number;
  readonly mallocs: number;
  readonly heapAlloc: number;
}

export interface ManagedServer {
  readonly pid: number;
  readonly nyteSocket: string;
  readonly engineSocket: string;
  readonly statsSocket?: string;
  stop(): Promise<void>;
}

function readObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected JSON object");
  }
  return Object.fromEntries(Object.entries(value));
}

function readNumberField(obj: Record<string, unknown>, key: string): number {
  const value = obj[key];
  if (typeof value !== "number") throw new Error(`Expected numeric field ${key}`);
  return value;
}

function readStringField(obj: Record<string, unknown>, key: string): string {
  const value = obj[key];
  if (typeof value !== "string") throw new Error(`Expected string field ${key}`);
  return value;
}

export function parseSeedOutput(raw: string): SeedOutput {
  const root = readObject(JSON.parse(raw));
  const rawChats = readObject(root["chats"]);
  const chats: Record<string, SeededChat> = {};
  for (const [key, entry] of Object.entries(rawChats)) {
    const obj = readObject(entry);
    chats[key] = {
      id: readStringField(obj, "id"),
      lastTurn: readStringField(obj, "lastTurn"),
      turns: readNumberField(obj, "turns"),
    };
  }
  return { chats };
}

function parseServerStats(raw: string): ServerStats {
  const obj = readObject(JSON.parse(raw));
  return {
    cpuUs: readNumberField(obj, "cpuUs"),
    totalAlloc: readNumberField(obj, "totalAlloc"),
    mallocs: readNumberField(obj, "mallocs"),
    heapAlloc: readNumberField(obj, "heapAlloc"),
  };
}

const activeChildren = new Set<ChildProcess>();

export function killAllChildren(): void {
  for (const child of activeChildren) {
    if (child.exitCode === null) {
      try {
        child.kill("SIGKILL");
      } catch {
        continue;
      }
    }
  }
}

async function waitForServer(socketPath: string, child: ChildProcess): Promise<void> {
  const deadline = performance.now() + 20_000;
  while (performance.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`server exited prematurely with code ${child.exitCode}`);
    }
    if (existsSync(socketPath)) {
      const probe = dialLocal(socketPath);
      try {
        await probe.call("server.version", {});
        probe.close();
        return;
      } catch {
        probe.close();
      }
    }
    await sleep(25);
  }
  throw new Error(`timed out waiting for server socket ${socketPath}`);
}

export async function startRealNyteServer(
  nyteBin: string,
  homeDir: string,
): Promise<ManagedServer> {
  const child = spawn(
    nyteBin,
    ["server", "run", "--home", homeDir, "--engine=false", "--log-level=error"],
    {
      env: { ...process.env, NYTE_HOME: homeDir },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  activeChildren.add(child);
  const stderrChunks: string[] = [];
  child.stderr?.on("data", (d: Buffer) => stderrChunks.push(d.toString("utf8")));
  const exited = new Promise<void>((done) => {
    child.once("exit", () => {
      activeChildren.delete(child);
      done();
    });
  });

  const nyteSocket = join(homeDir, "server", "nyte.sock");
  const engineSocket = join(homeDir, "server", "engine.sock");
  try {
    await waitForServer(nyteSocket, child);
  } catch (err) {
    child.kill("SIGKILL");
    await exited;
    throw new Error(`${String(err)}\nstderr: ${stderrChunks.join("")}`, { cause: err });
  }

  return {
    pid: child.pid ?? 0,
    nyteSocket,
    engineSocket,
    async stop() {
      if (child.exitCode === null) {
        child.kill("SIGTERM");
        await Promise.race([exited, sleep(5000)]);
        if (child.exitCode === null) {
          child.kill("SIGKILL");
          await exited;
        }
      }
    },
  };
}

export async function startInstrumentedServer(
  benchBin: string,
  homeDir: string,
  statsSocket: string,
): Promise<ManagedServer> {
  const child = spawn(benchBin, ["serve", "--home", homeDir, "--stats-sock", statsSocket], {
    env: { ...process.env, NYTE_HOME: homeDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  activeChildren.add(child);
  const stderrChunks: string[] = [];
  child.stderr?.on("data", (d: Buffer) => stderrChunks.push(d.toString("utf8")));
  const exited = new Promise<void>((done) => {
    child.once("exit", () => {
      activeChildren.delete(child);
      done();
    });
  });

  const nyteSocket = join(homeDir, "server", "nyte.sock");
  const engineSocket = join(homeDir, "server", "engine.sock");
  try {
    await waitForServer(nyteSocket, child);
  } catch (err) {
    child.kill("SIGKILL");
    await exited;
    throw new Error(`${String(err)}\nstderr: ${stderrChunks.join("")}`, { cause: err });
  }

  return {
    pid: child.pid ?? 0,
    nyteSocket,
    engineSocket,
    statsSocket,
    async stop() {
      if (child.exitCode === null) {
        child.kill("SIGTERM");
        await Promise.race([exited, sleep(5000)]);
        if (child.exitCode === null) {
          child.kill("SIGKILL");
          await exited;
        }
      }
    },
  };
}

export function readServerStats(statsSocket: string): Promise<ServerStats> {
  return new Promise((resolveStats, rejectStats) => {
    const req = http.request({ socketPath: statsSocket, path: "/stats", method: "GET" }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        try {
          resolveStats(parseServerStats(Buffer.concat(chunks).toString("utf8")));
        } catch (err) {
          rejectStats(err);
        }
      });
    });
    req.on("error", rejectStats);
    req.end();
  });
}

export async function claimLiveRun(
  ownerSocket: string,
  engineSocket: string,
  chatId: IdChat,
): Promise<{
  readonly engine: Server;
  readonly runId: IdRun;
  readonly turnId: IdEntry;
  release(): Promise<void>;
}> {
  const owner = dialLocal(ownerSocket);
  const engine = dialLocal(engineSocket);
  const claimAbort = new AbortController();
  const claimStream = engine.watch("runs.claim", { wait: true }, { signal: claimAbort.signal });
  const claimIter = claimStream[Symbol.asyncIterator]();

  const turnId = newEntryId();
  await owner.call("chats.send", {
    chat: chatId,
    id: turnId,
    text: "Stream benchmark prompt: analyze and implement the optimizations.",
  });
  owner.close();

  const claimed = await claimIter.next();
  if (claimed.done || claimed.value === undefined) {
    claimAbort.abort();
    engine.close();
    throw new Error("runs.claim ended without claiming run");
  }
  const runId = claimed.value.run.id;

  return {
    engine,
    runId,
    turnId,
    async release() {
      await engine.call("runs.finish", { run: runId }).catch(() => undefined);
      claimAbort.abort();
      await claimIter.return?.().catch(() => undefined);
      engine.close();
    },
  };
}
