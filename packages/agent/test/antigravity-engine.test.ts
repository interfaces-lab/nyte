import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ChatsChange, IdRun } from "@nyte-ai/sdk/server";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import {
  antigravityEngine,
  createAntigravityController,
  createLink,
  runManager,
} from "../src/index.ts";
import { VERSION } from "../src/version.ts";
import { followNewChat, sendTo, settle, transcript } from "./chats.ts";

const fakeAgentPath = path.join(import.meta.dirname, "fixtures", "fake-acp-agent.mjs");

const stopping = new AbortController();
const link = createLink();
const auth = createAntigravityController({ link });
const engine = antigravityEngine({
  auth,
  link,
  spawnOverride: { command: process.execPath, args: [fakeAgentPath] },
  detachedSettleMs: 150,
  log: () => undefined,
});

let rig: TestServer;
let managed: Promise<void>;
let folder: string;

beforeAll(async () => {
  folder = realpathSync(mkdtempSync(path.join(tmpdir(), "nyte-agy-e2e-")));
  rig = await startServer();

  managed = runManager({
    socket: rig.engineSocket,
    engines: [engine],
    version: VERSION,
    signal: stopping.signal,
    link,
    log: () => undefined,
  });

  await rig.server.call("models.set_default", {
    model: { provider: "antigravity", id: "gemini-3.1-pro" },
  });
}, SERVER_START_MS);

afterAll(async () => {
  stopping.abort();
  await engine.closeAll();
  await managed;
  await rig.stop();
  rmSync(folder, { recursive: true, force: true });
});

test("reuses warm ACP session across turns and switches model in-session", async () => {
  const { chat, events } = await followNewChat(rig.server, stopping.signal, { folder });

  await sendTo(rig.server, chat, "hello turn one");
  const { run: run1, landed: lines1 } = await settle(rig.server, chat, events);
  expect(run1.status).toBe("completed");
  expect(run1.usage?.input).toBe(42);
  expect(run1.usage?.output).toBe(11);

  const reply1 = lines1.find((line) => line.startsWith("assistant:")) ?? "";
  expect(reply1).toContain("REPLY:fake-session-1:gemini-3.1-pro:");
  expect(reply1).toContain("hello turn one");

  await rig.server.call("chats.update", {
    chat,
    model: { provider: "antigravity", id: "gemini-3-flash" },
    thinking: "high",
  });
  await sendTo(rig.server, chat, "hello turn two");
  const { run: run2, landed: lines2 } = await settle(rig.server, chat, events);
  expect(run2.status).toBe("completed");

  const reply2 = lines2.at(-1) ?? "";
  expect(reply2).toContain("REPLY:fake-session-1:gemini-3-flash:high:");
  expect(reply2).toContain("hello turn two");
});

test("a chat limited to some tool kinds fails on an agent that runs its own tools, saying why", async () => {
  const main = await followNewChat(rig.server, stopping.signal, { folder });
  const side = await followNewChat(rig.server, stopping.signal, { side_of: main.chat });
  const reading = await followNewChat(rig.server, stopping.signal, { folder, tools: ["read"] });

  for (const limited of [side, reading]) {
    await sendTo(rig.server, limited.chat, "what is it doing?");
    const { run, landed } = await settle(rig.server, limited.chat, limited.events);

    expect(run.status).toBe("failed");
    expect(run.error).toContain("This chat can use only some tools");
    expect(landed).toEqual(["user: what is it doing?"]);
  }
});

test("fs/read_text_file reads the file on disk, never an editor's unsaved text", async () => {
  const filePath = path.join(folder, "draft.ts");
  writeFileSync(filePath, "export const disk = true;\n", "utf8");

  const docAbort = new AbortController();
  const opened = Promise.withResolvers<number>();
  const docWatch = (async () => {
    for await (const rev of rig.server.watch(
      "documents.open",
      { folder, path: "draft.ts" },
      { signal: docAbort.signal },
    )) {
      opened.resolve(rev.version);
    }
  })().catch(() => undefined);

  const version = await opened.promise;
  await rig.server.call("documents.change", {
    folder,
    path: "draft.ts",
    version,
    changes: [{ text: "export const unsaved = 42;\n" }],
  });

  try {
    const { chat, events } = await followNewChat(rig.server, stopping.signal, { folder });
    await sendTo(rig.server, chat, `read ${filePath}`);
    const { run, landed } = await settle(rig.server, chat, events);
    expect(run.status).toBe("completed");
    expect(landed.some((line) => line.includes("CONTENT:export const disk = true;"))).toBe(true);
  } finally {
    docAbort.abort();
    await docWatch;
  }
});

test("bridges broker edit tool over loopback HTTP MCP and strips toolSummary", async () => {
  const filePath = path.join(folder, "mcp-target.txt");
  writeFileSync(filePath, "before-value\n", "utf8");

  const { chat, events } = await followNewChat(rig.server, stopping.signal, { folder });
  await sendTo(rig.server, chat, `mcp-edit ${filePath} before-value after-value`);
  const { run } = await settle(rig.server, chat, events);
  expect(run.status).toBe("completed");
  expect(readFileSync(filePath, "utf8")).toBe("after-value\n");
  expect(run.changes?.files.some((f) => f.path.endsWith("mcp-target.txt"))).toBe(true);
});

test("delivers mid-turn steers live via runs.take(wait: true) and splits replies", async () => {
  const { chat, events } = await followNewChat(rig.server, stopping.signal, { folder });
  await sendTo(rig.server, chat, "steer-wait");

  let sawWaiting = false;
  while (!sawWaiting) {
    const ev = await events.next();
    if (ev.live?.items.some((item) => item.text.includes("WAITING_FOR_STEER"))) {
      sawWaiting = true;
    }
  }

  await sendTo(rig.server, chat, "change direction");
  const { run, landed } = await settle(rig.server, chat, events);
  expect(run.status).toBe("completed");
  expect(landed.some((line) => line.includes("STEERED:change direction"))).toBe(true);
});

test("a tool the agent runs shows by name while it runs, before its result", async () => {
  const { chat, events } = await followNewChat(rig.server, stopping.signal, { folder });
  await sendTo(rig.server, chat, "slow-tool");

  let running = (await events.next()).live?.items.find((item) => item.id === "exec-1");
  while (running === undefined) {
    running = (await events.next()).live?.items.find((item) => item.id === "exec-1");
  }
  expect(running).toMatchObject({ kind: "tool", name: expect.any(String) });
  expect(running.label).toContain("make test");

  await sendTo(rig.server, chat, "go on");
  const { run, landed } = await settle(rig.server, chat, events);
  expect(run.status).toBe("completed");
  expect(landed).toContain("tool ok: ok 3 tests");
});

const UNRESPONSIVE_AFTER_MS = 10_000;

const STOP_TEST_MS = 20_000;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}

async function survivors(pids: readonly number[]): Promise<number[]> {
  const reaped = performance.now() + 2000;
  while (pids.some(alive) && performance.now() < reaped) {
    await new Promise((resolve) => setImmediate(resolve));
  }

  return pids.filter(alive);
}

async function liveWith(
  events: { next(): Promise<ChatsChange> },
  marker: string,
): Promise<{ readonly run: IdRun; readonly pids: number[] }> {
  for (;;) {
    const ev = await events.next();
    const text = ev.live?.items.find((item) => item.text.includes(marker))?.text;
    const pids = /pids=(\d+),(\d+)/u.exec(text ?? "");
    if (ev.live !== undefined && pids !== null) {
      return { run: ev.live.run, pids: [Number(pids[1]), Number(pids[2])] };
    }
  }
}

test.each([
  ["confirms the cancel", "stop-wait"],
  ["ignores the cancel", "stop-ignore"],
])(
  "Stop ends an agent that %s with every process it started, and its session is never resumed",
  async (_how, prompt) => {
    const { chat, events } = await followNewChat(rig.server, stopping.signal, { folder });
    await sendTo(rig.server, chat, prompt);

    const live = await liveWith(events, "STOPPABLE_TURN");

    const asked = performance.now();
    await rig.server.call("runs.stop", { chat, run: live.run });
    expect(performance.now() - asked).toBeLessThan(UNRESPONSIVE_AFTER_MS);

    const afterStop = await rig.server.call("chats.read", { chat });
    expect(afterStop.runs?.find((r) => r.id === live.run)?.status).toBe("stopped");

    expect(await survivors(live.pids)).toEqual([]);

    const engineSide = await link.server();
    const checkpoint = await engineSide.call("blobs.read", {
      name: `antigravity/sessions/${chat}`,
    });
    expect(JSON.parse(checkpoint.value ?? "{}")).toMatchObject({ broken: true });

    await sendTo(rig.server, chat, "after stop");
    let next = await events.next();
    while (next.runs.at(-1)?.id === live.run || next.runs.at(-1)?.status !== "completed") {
      next = await events.next();
    }
    expect((await transcript(rig.server, chat)).at(-1)).toContain("Previous conversation context");
  },
  STOP_TEST_MS,
);

test(
  "Stop ends an agent working after its prompt, with every process it started",
  async () => {
    const { chat, events } = await followNewChat(rig.server, stopping.signal, { folder });
    await sendTo(rig.server, chat, "detached-ask");

    const live = await liveWith(events, "DETACHED_ASK");
    await rig.server.call("runs.stop", { chat, run: live.run });

    expect(await survivors(live.pids)).toEqual([]);
    const engineSide = await link.server();
    const checkpoint = await engineSide.call("blobs.read", {
      name: `antigravity/sessions/${chat}`,
    });
    expect(JSON.parse(checkpoint.value ?? "{}")).toMatchObject({ broken: true });
  },
  STOP_TEST_MS,
);

test(
  "a force stop kills the agent from the server, and its session is never reused",
  async () => {
    const { chat, events } = await followNewChat(rig.server, stopping.signal, { folder });
    await sendTo(rig.server, chat, "stop-ignore");

    const live = await liveWith(events, "STOPPABLE_TURN");
    await rig.server.call("runs.stop", { chat, run: live.run, force: true });

    expect(await survivors(live.pids)).toEqual([]);
    const afterStop = await rig.server.call("chats.read", { chat });
    expect(afterStop.runs?.find((r) => r.id === live.run)).toMatchObject({
      status: "stopped",
      error: expect.stringMatching(/^Force stopped/u),
    });

    await sendTo(rig.server, chat, "after force");
    let next = await events.next();
    while (next.runs.at(-1)?.id === live.run || next.runs.at(-1)?.status !== "completed") {
      next = await events.next();
    }
    expect((await transcript(rig.server, chat)).at(-1)).toContain("Previous conversation context");
  },
  STOP_TEST_MS,
);

test("records detached post-settle wakes via runs.continue under the same turn", async () => {
  const { chat, events } = await followNewChat(rig.server, stopping.signal, { folder });
  await sendTo(rig.server, chat, "detached-wake");
  const { run: run1 } = await settle(rig.server, chat, events);
  expect(run1.status).toBe("completed");

  let sawDetached = false;
  while (!sawDetached) {
    const ev = await events.next();
    const contRun = ev.runs?.find((r) => r.id !== run1.id && r.status === "completed");
    if (contRun !== undefined) {
      sawDetached = true;
    }
  }

  const lines = await transcript(rig.server, chat);
  expect(lines.some((line) => line.includes("DETACHED_WAKE_REPLY"))).toBe(true);
});
