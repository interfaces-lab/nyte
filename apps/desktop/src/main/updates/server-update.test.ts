import type { AppWork } from "@nyte-ai/sdk/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ShellServerUpdate, ShellServerWait } from "../../shared/bridge-contract.ts";
import type { ServerStatus } from "../server-process.ts";
import { serverUpdate, serverWaits } from "./server-update.ts";
import type { ServerUpdatePorts } from "./server-update.ts";

const OLD: ServerStatus = {
  state: "running",
  version: "1.2.3",
  build: "old",
  thisBuild: "new",
  engine: "connected",
};

const FILE: ShellServerWait = { kind: "file", name: "a.txt" };
const CHAT: ShellServerWait = { kind: "chats", count: 1, provider: "claude-code" };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function updating(change: Partial<ServerUpdatePorts> = {}) {
  const app = {
    build: "old" as string | undefined,
    work: [] as readonly ShellServerWait[] | undefined,
    windows: [] as readonly ShellServerWait[],
    inFront: false,
  };
  const seen: ShellServerUpdate[] = [];
  const restarted = (): void => {
    app.build = "new";
  };
  const restartIfSafe = vi.fn(async () => {
    restarted();

    return true;
  });
  const restart = vi.fn(async () => restarted());
  const update = serverUpdate({
    running: () => app.build,
    work: async () => app.work,
    restartIfSafe,
    restart,
    windows: () => app.windows,
    inFront: () => app.inFront,
    changed: (next) => seen.push(next),
    ...change,
  });

  return { app, seen, restartIfSafe, restart, update };
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

test("a server with nothing to lose restarts as the app opens, even with Nyte in front", async () => {
  const { app, seen, restartIfSafe, update } = updating();

  app.inFront = true;
  await update.begin(OLD, "1.2.4");

  expect(restartIfSafe).toHaveBeenCalledOnce();
  expect(seen).toEqual([{ kind: "restarting" }, { kind: "current" }]);
  await pass(60_000);
  expect(restartIfSafe).toHaveBeenCalledOnce();
});

test("it waits for work, then for Nyte to go out of front, then restarts once", async () => {
  const { app, restartIfSafe, update } = updating();

  app.work = [CHAT];
  app.inFront = true;
  await update.begin(OLD, "1.2.4");
  expect(update.state()).toEqual({ kind: "waiting", on: [CHAT] });

  app.work = [];
  app.windows = [FILE];
  await pass(5000);
  expect(update.state()).toEqual({ kind: "waiting", on: [FILE] });

  app.windows = [];
  await pass(20_000);
  expect(update.state()).toEqual({ kind: "waiting", on: [{ kind: "in_front" }] });
  expect(restartIfSafe).not.toHaveBeenCalled();

  app.inFront = false;
  await pass(5000);
  expect(restartIfSafe).not.toHaveBeenCalled();
  await pass(5000);
  expect(restartIfSafe).toHaveBeenCalledOnce();
  expect(update.state()).toEqual({ kind: "current" });
});

test("a server that can't say what it would lose is never restarted on its own", async () => {
  const { app, restartIfSafe, update } = updating();

  app.work = undefined;
  await update.begin(OLD, "1.2.4");
  await pass(600_000);

  expect(update.state()).toEqual({ kind: "waiting", on: [{ kind: "unknown" }] });
  expect(restartIfSafe).not.toHaveBeenCalled();
});

test("a refusal, or a restart that fails, goes back to waiting and tries again a minute later", async () => {
  const restartIfSafe = vi
    .fn<() => Promise<boolean>>()
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce(new Error("Couldn't start"))
    .mockResolvedValue(true);
  const { update } = updating({ restartIfSafe });

  await update.begin(OLD, "1.2.4");
  expect(update.state().kind).toBe("waiting");
  await pass(50_000);
  expect(restartIfSafe).toHaveBeenCalledTimes(1);
  await pass(15_000);
  expect(restartIfSafe).toHaveBeenCalledTimes(2);
  expect(update.state().kind).toBe("waiting");
  await pass(70_000);
  expect(restartIfSafe).toHaveBeenCalledTimes(3);
  expect(update.state()).toEqual({ kind: "current" });
});

test("a newer server, and one on the app's build, are left alone", async () => {
  const { seen, restartIfSafe, update } = updating();

  await update.begin({ ...OLD, version: "1.3.0" }, "1.2.4");
  await update.begin({ ...OLD, build: "new" }, "1.2.4");
  await pass(60_000);

  expect(restartIfSafe).not.toHaveBeenCalled();
  expect(seen).toEqual([]);
});

test("it stops for good once something else replaced the server, so two apps never take turns", async () => {
  const { app, restartIfSafe, update } = updating();

  app.work = [CHAT];
  await update.begin(OLD, "1.2.4");
  app.build = undefined;
  await pass(20_000);
  expect(update.state().kind).toBe("waiting");

  app.build = "another";
  app.work = [];
  await pass(60_000);
  expect(update.state()).toEqual({ kind: "current" });
  expect(restartIfSafe).not.toHaveBeenCalled();
});

test("Finish Now restarts at once, and goes back to waiting when that fails", async () => {
  const restart = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error("Couldn't start"))
    .mockResolvedValue(undefined);
  const { app, seen, update } = updating({ restart });

  app.work = [CHAT];
  await update.begin(OLD, "1.2.4");
  await expect(update.restart()).rejects.toThrow("Couldn't start");
  expect(update.state()).toEqual({ kind: "waiting", on: [CHAT] });

  await update.restart();
  expect(seen.slice(-2)).toEqual([{ kind: "restarting" }, { kind: "current" }]);
});

test("a restart asked for from Settings with no update waiting says nothing about one", async () => {
  const { seen, restart, update } = updating();

  await update.restart();

  expect(restart).toHaveBeenCalledOnce();
  expect(seen).toEqual([]);
});

const model = { provider: "claude-code", id: "opus" };
const run = { id: "run_1", title: "", status: "running" } as const;

test("the work becomes what would be lost: unsaved files, chats by agent, and terminals", () => {
  const work: AppWork = {
    runs: [
      { ...run, chat: "chat_1", model, external: true, fate: "fails" },
      { ...run, chat: "chat_2", model, external: true, fate: "fails" },
      { ...run, chat: "chat_3", calling: true, fate: "waits" },
      { ...run, chat: "chat_4", fate: "resumes" },
    ],
    terminals: [
      { id: "term_1", name: "pnpm dev" },
      { id: "term_2", name: "claude", resumes: true },
    ],
    documents: [{ path: "/repo/a.txt" }],
  };

  expect(serverWaits(work)).toEqual([
    FILE,
    { kind: "chats", count: 2, provider: "claude-code" },
    { kind: "chats", count: 1 },
    { kind: "terminal", name: "pnpm dev" },
  ]);
  expect(serverWaits({ ...work, runs: [], terminals: [], documents: [] })).toEqual([]);
});

test("a server that doesn't report unsaved files can't promise there are none", () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- an older server's answer has no documents
  expect(serverWaits({ runs: [], terminals: [] } as unknown as AppWork)).toBeUndefined();
});
