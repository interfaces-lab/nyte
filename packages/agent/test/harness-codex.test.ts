import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { ModelsLimits } from "@nyte-ai/sdk/server";
import type { AgentToolResult, AgentWriter } from "../src/agents/writer.ts";
import { codex } from "../src/harness/codex.ts";
import { readFileChangeEdits } from "../src/harness/codex-items.ts";
import { threadView, trackThreads } from "../src/harness/codex-threads.ts";
import type { SessionEvents, SubagentEnd } from "../src/harness/harness.ts";
import { undoHunks } from "../src/harness/hunks.ts";
import type { Json } from "../src/read.ts";
import { FAKE_CODEX, readLog, tempFolder } from "./agents.ts";

function recordWriter(
  onText: () => void = () => undefined,
  onResult: (result: AgentToolResult) => void = () => undefined,
): AgentWriter {
  let said = "";

  return {
    text(delta) {
      said += delta;
      onText();
    },
    thinking: () => undefined,
    tool: () => undefined,
    toolOutput: () => undefined,
    toolResult: (_id, result) => onResult(result),
    locate: () => Promise.resolve(undefined),
    compact: () => undefined,
    usage: () => undefined,
    takeText: () => said,
    flush: () => undefined,
    finish: () => Promise.resolve(),
  };
}

function recordEvents() {
  const ended = new Map<string, SubagentEnd>();
  const reported: string[] = [];
  const results = new Map<string, AgentToolResult[]>();
  const limits: ModelsLimits[] = [];
  const events: SessionEvents = {
    subagent: (id) => ({
      writer: recordWriter(undefined, (result) =>
        results.set(id, [...(results.get(id) ?? []), result]),
      ),
      opened: Promise.resolve(undefined),
      end: (end) => void ended.set(id, end),
    }),
    background: () => undefined,
    commandEnded: (command) => void reported.push(command),
    limits: (now) => void limits.push(now),
    woke: () => undefined,
  };

  return { events, ended, reported, results, limits };
}

function followThreads(cwd = "/", compacting = false) {
  const recorded = recordEvents();
  const requests: { readonly method: string; readonly params: Json }[] = [];
  const collected = new Set<unknown>();
  const shown: AgentToolResult[] = [];
  const view = threadView(
    recordWriter(undefined, (result) => shown.push(result)),
    cwd,
    !compacting,
  );
  const threads = trackThreads({
    cwd,
    main: () => "main",
    events: recorded.events,
    request: async (method, params) => {
      requests.push({ method, params });

      return { terminated: !collected.has(params["processId"]) };
    },
  });
  const hear = (method: string, sent: Json = {}): void =>
    threads.hear(method, { threadId: "main", ...sent }, view);
  const command = (id: string, threadId = "main") => {
    const item = { type: "commandExecution", id, processId: id, command: id };

    hear("item/started", { threadId, item });

    return () => hear("item/completed", { item: { ...item, status: "completed", exitCode: 0 } });
  };
  const spawn = (parent: string, child: string): void =>
    hear("item/completed", {
      threadId: parent,
      item: {
        type: "subAgentActivity",
        id: `spawn-${child}`,
        kind: "started",
        agentThreadId: child,
        agentPath: `/root/${child}`,
      },
    });

  return { ...recorded, shown, threads, requests, collected, hear, command, spawn };
}

test("Codex is told of a command that ended while it worked unless a poll of its own collected the end", async () => {
  const { hear, command, collected, reported } = followThreads();
  const endLeft = command("left");

  hear("thread/tokenUsage/updated");
  hear("turn/completed", { turn: { status: "completed" } });

  const endMissed = command("missed");
  const endPolled = command("polled");

  collected.add("quick");
  command("quick")();
  hear("thread/tokenUsage/updated");
  hear("item/started", { item: { type: "fileChange", id: "patch" } });
  endMissed();
  collected.add("polled").add("left");
  endPolled();
  hear("item/commandExecution/terminalInteraction", { itemId: "left" });
  hear("thread/tokenUsage/updated");
  endLeft();
  hear("turn/completed", { turn: { status: "completed" } });

  await expect.poll(() => reported).toEqual(["missed"]);
});

test("a command is reported though it ended before the step that started it, and no probe reaches one that has its ID now", async () => {
  const { hear, requests, reported } = followThreads();
  const start = (id: string, processId: string) => {
    const item = { type: "commandExecution", id, processId, command: id };

    hear("item/started", { item });

    return () => hear("item/completed", { item: { ...item, status: "completed", exitCode: 0 } });
  };

  start("early", "1")();
  start("reused", "2")();
  start("server", "2");
  hear("turn/completed", { turn: { status: "completed" } });

  await expect.poll(() => reported).toEqual(["early"]);
  expect(requests.map(({ params }) => params["processId"])).toEqual(["1"]);
});

test("a subagent from before the session was resumed shows once it works again", () => {
  const { hear, threads, ended } = followThreads();
  const sends = (id: string): void =>
    hear("item/completed", {
      item: { type: "subAgentActivity", id, kind: "interacted", agentThreadId: "old" },
    });

  sends("first");
  expect(threads.working).toBe(false);
  hear("turn/started", { threadId: "old", turn: { id: "turn" } });
  sends("second");
  expect(threads.working).toBe(true);
  hear("turn/completed", { threadId: "old", turn: { status: "completed" } });
  hear("turn/completed", { turn: { status: "completed" } });

  expect(ended.get("old")).toEqual({ error: undefined, told: false });
});

test("a subagent Codex tells of before saying who started it keeps what it said and its end", () => {
  const { hear, spawn, threads, ended } = followThreads();

  hear("turn/started", { threadId: "quick", turn: { id: "turn" } });
  hear("turn/completed", { threadId: "quick", turn: { status: "completed" } });
  spawn("main", "quick");
  hear("turn/completed", { turn: { status: "completed" } });

  expect(ended.get("quick")).toEqual({ error: undefined, told: false });
  expect(threads.working).toBe(false);
});

test("a report that comes while Codex writes a summary is left for the chat", () => {
  const { hear, spawn, ended, shown } = followThreads("/", true);

  spawn("main", "one");
  spawn("main", "two");
  shown.length = 0;
  hear("turn/completed", { threadId: "one", turn: { status: "completed" } });
  hear("item/completed", {
    item: {
      type: "collabAgentToolCall",
      id: "wait",
      tool: "wait",
      agentsStates: { two: { status: "completed", message: "Done." } },
    },
  });
  hear("thread/tokenUsage/updated");
  hear("item/started", { item: { type: "agentMessage", id: "summary" } });

  expect([...ended.values()]).toEqual([
    { error: undefined, told: false },
    { error: undefined, told: false },
  ]);
  expect(shown).toEqual([]);
});

test("stopping Codex ends the command it keeps polling, not those it moved on from", async () => {
  const { threads, hear, command, requests } = followThreads();

  command("server");
  hear("thread/tokenUsage/updated");
  command("tests");
  hear("thread/tokenUsage/updated");
  hear("item/commandExecution/terminalInteraction", { itemId: "tests" });
  hear("thread/tokenUsage/updated");
  await threads.endAwaitedCommands("main");

  expect(requests.map(({ params }) => params["processId"])).toEqual(["tests"]);
});

test("a subagent's own wait doesn't take the reports meant for the main agent", () => {
  const { hear, spawn, ended } = followThreads();

  spawn("main", "one");
  spawn("main", "two");
  hear("turn/completed", { threadId: "one", turn: { status: "completed" } });
  hear("item/completed", {
    threadId: "two",
    item: { type: "collabAgentToolCall", id: "wait", tool: "wait", agentsStates: {} },
  });
  expect(ended.size).toBe(0);
  hear("turn/completed", { turn: { status: "completed" } });

  expect(ended.get("one")).toEqual({ error: undefined, told: false });
});

test("a Codex subagent can be stopped before its turn is known", async () => {
  const { threads, spawn, requests } = followThreads();

  spawn("main", "child");
  await threads.stop("child");

  expect(requests).toEqual([
    { method: "turn/interrupt", params: { threadId: "child", turnId: "" } },
  ]);
});

test("stopping a subagent ends the command it waits on, not the main agent's", async () => {
  const { threads, spawn, command, requests } = followThreads();

  spawn("main", "child");
  command("mine");
  command("its", "child");
  await threads.stop("child");

  expect(requests.map(({ method, params }) => params["processId"] ?? method)).toEqual([
    "its",
    "turn/interrupt",
  ]);
});

test("a subagent's own wait shows the reports of the subagents it started", () => {
  const { hear, spawn, results } = followThreads();
  const wait = (): void =>
    hear("item/completed", {
      threadId: "lead",
      item: { type: "collabAgentToolCall", id: "wait", tool: "wait", agentsStates: {} },
    });

  spawn("main", "lead");
  spawn("lead", "helper");
  hear("item/completed", {
    threadId: "helper",
    item: { type: "agentMessage", id: "said", text: "Helped." },
  });
  hear("turn/completed", { threadId: "helper", turn: { status: "completed" } });
  wait();
  wait();

  expect(results.get("lead")?.map(({ text }) => text)).toEqual([
    "Working in the background.",
    "Helped.",
    "No subagent has finished yet.",
  ]);
});

const section = (from: string, to: string, body: string): string =>
  `diff --git a/${from} b/${to}\n${body}`;

test("a file Codex added or moved over another keeps the other's text, by the turn's diff", () => {
  const folder = tempFolder();
  const cwd = join(folder, "app");

  mkdirSync(join(folder, ".git"));
  mkdirSync(cwd);
  const { hear, shown } = followThreads(cwd);
  const add = (name: string, diff: string) => ({
    path: join(cwd, name),
    kind: { type: "add" },
    diff,
  });

  for (const name of ["new.txt", "taken.txt", "target.txt", "unknown.txt"]) {
    writeFileSync(join(cwd, name), "after\n");
  }
  hear("item/completed", {
    item: {
      type: "fileChange",
      id: "patch",
      status: "completed",
      changes: [
        add("new.txt", "after\n"),
        add("taken.txt", "after\n"),
        add("unknown.txt", "after\n"),
        {
          path: join(cwd, "source.txt"),
          kind: { type: "update", move_path: join(cwd, "target.txt") },
          diff: "@@ -1 +1 @@\n-source\n+after\n",
        },
      ],
    },
  });
  hear("thread/tokenUsage/updated");
  hear("turn/diff/updated", {
    diff: [
      section(
        "app/new.txt",
        "app/new.txt",
        "new file mode 100644\nindex 0..1\n--- /dev/null\n+++ b/app/new.txt\n@@ -0,0 +1 @@\n+after\n",
      ),
      section(
        "app/taken.txt",
        "app/taken.txt",
        "index 2..1\n--- a/app/taken.txt\n+++ b/app/taken.txt\n@@ -1 +1 @@\n-mine\n+after\n",
      ),
      section(
        "app/target.txt",
        "app/target.txt",
        "index 3..1\n--- a/app/target.txt\n+++ b/app/target.txt\n@@ -1 +1 @@\n-target\n+after\n",
      ),
    ].join(""),
  });

  expect(shown.map(({ edits }) => edits)).toEqual([
    [
      { path: join(cwd, "new.txt"), new_text: "after\n" },
      { path: join(cwd, "taken.txt"), old_text: "mine\n", new_text: "after\n" },
      { path: join(cwd, "source.txt"), old_text: "source\n" },
      { path: join(cwd, "target.txt"), old_text: "target\n", new_text: "after\n" },
    ],
  ]);
});

test("a patch without a diff of its own takes no other's, and the diff's folder is the one of the turn's start", () => {
  const folder = tempFolder();
  const cwd = join(folder, "app");

  mkdirSync(cwd);
  const { hear, shown } = followThreads(cwd);
  const patch = (id: string, name: string, type: string, diff: string): void =>
    hear("item/completed", {
      item: {
        type: "fileChange",
        id,
        status: "completed",
        changes: [{ path: join(cwd, name), kind: { type }, diff }],
      },
    });

  mkdirSync(join(folder, ".git"));
  patch("same", "same", "add", "same\n");
  patch("over", "x", "add", "middle\n");
  hear("turn/diff/updated", {
    diff: section("x", "x", "--- a/x\n+++ b/x\n@@ -1 +1 @@\n-mine\n+middle\n"),
  });
  patch("gone", "x", "delete", "middle\n");
  hear("turn/completed", { turn: { status: "completed" } });

  expect(shown.map(({ edits }) => edits)).toEqual([
    [],
    [{ path: join(cwd, "x"), old_text: "mine\n", new_text: "middle\n" }],
    [{ path: join(cwd, "x"), old_text: "middle\n" }],
  ]);
});

test("a file Codex wrote over without changing it isn't taken for another of its name, nor one it wrote twice for a new one", () => {
  const cwd = tempFolder();
  const { hear, shown } = followThreads(cwd);
  const patch = (id: string, diff: string, ...names: string[]): void => {
    const changes = names.map((name) => ({ path: join(cwd, name), kind: { type: "add" }, diff }));

    hear("item/completed", { item: { type: "fileChange", id, status: "completed", changes } });
    hear("turn/diff/updated", {
      diff: section("foo", "foo", "new file mode 100644\n--- /dev/null\n+++ b/foo\n"),
    });
  };

  mkdirSync(join(cwd, "app"));
  patch("first", "one\n", "foo", "app/foo");
  patch("second", "two\n", "foo");

  expect(shown.map(({ edits }) => edits)).toEqual([
    [{ path: join(cwd, "foo"), new_text: "one\n" }],
    [{ path: join(cwd, "foo"), old_text: "one\n", new_text: "two\n" }],
  ]);
});

test("a file Codex updated or moved that has changed again since isn't recorded as created", () => {
  const folder = tempFolder();
  const change = (path: string, move_path?: string) => ({
    path: join(folder, path),
    kind: { type: "update", move_path: move_path && join(folder, move_path) },
    diff: "@@ -1 +1 @@\n-one\n+two\n",
  });

  writeFileSync(join(folder, "edited.txt"), "three\n");
  writeFileSync(join(folder, "moved.txt"), "three\n");

  expect(
    readFileChangeEdits(
      { changes: [change("edited.txt"), change("old.txt", "moved.txt")] },
      folder,
      [folder],
      "",
      new Map(),
    ),
  ).toEqual([]);
});

test("a change at the end of a very long file can be undone", () => {
  const head = "line\n".repeat(300_000);

  expect(
    undoHunks(`${head}new\n`, [{ newStart: 300_001, newLines: 1, lines: ["-old", "+new"] }]) ===
      `${head}old\n`,
  ).toBe(true);
});

async function openCodex(events?: SessionEvents) {
  const log = join(mkdtempSync(join(tmpdir(), "nyte-fake-codex-")), "codex.jsonl");
  const harness = codex({ executable: FAKE_CODEX });
  const env = { ...process.env, FAKE_CODEX_LOG: log };

  await harness.detect({ env, signal: AbortSignal.timeout(10_000), log: () => undefined });
  const session = await harness.open({
    cwd: tempFolder(),
    env,
    model: { id: "fake-mini", modes: [] },
    events,
    log: () => undefined,
  });
  const compact = (instructions: string, writer: AgentWriter): Promise<string> | undefined =>
    session.compact?.("", instructions, {
      writer,
      ask: () => Promise.resolve({ dismiss: true }),
      askQuestions: () => Promise.resolve({ dismiss: true }),
      retrying: () => undefined,
      progress: () => undefined,
      reportJob: () => undefined,
    });

  return { log, session, compact };
}

test("stopping Codex while it writes the summary leaves its context as it was", async () => {
  const { log, session, compact } = await openCodex();
  const begun = Promise.withResolvers<void>();
  const compacting = compact("summarize slowly", recordWriter(begun.resolve));

  await begun.promise;
  await session.interrupt();
  expect(await compacting).toBe("");
  await session.close();

  expect(readLog(log).at(-1)?.method).toBe("turn/interrupt");
});

test("a rolling update of Codex's limits keeps the windows it leaves out, and other limits don't count", async () => {
  const { events, limits } = recordEvents();
  const { session, compact } = await openCodex(events);

  await compact("what I asked the summary to keep", recordWriter());
  await session.close();

  expect(limits).toMatchObject([
    {
      plan: "pro",
      windows: [
        { id: "seven_day", used_percent: 9 },
        { id: "five_hour", used_percent: 3 },
      ],
    },
  ]);
});
