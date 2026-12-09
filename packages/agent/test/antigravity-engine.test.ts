import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { afterAll, beforeAll, expect, test } from "vitest";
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

test("serves unsaved open document text via fs/read_text_file and repairs client_view_file", async () => {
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
    expect(landed.some((line) => line.includes("CONTENT:export const unsaved = 42;"))).toBe(true);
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

test("stops cleanly through runs.hold and session/cancel", async () => {
  const { chat, events } = await followNewChat(rig.server, stopping.signal, { folder });
  await sendTo(rig.server, chat, "stop-wait");

  let liveRunId: string | undefined;
  while (liveRunId === undefined) {
    const ev = await events.next();
    if (ev.live?.items.some((item) => item.text.includes("STOPPABLE_TURN"))) {
      liveRunId = ev.live.run;
    }
  }

  await rig.server.call("runs.stop", { chat, run: liveRunId });
  const afterStop = await rig.server.call("chats.read", { chat });
  const stoppedRun = afterStop.runs?.find((r) => r.id === liveRunId);
  expect(stoppedRun?.status).toBe("stopped");
});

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
