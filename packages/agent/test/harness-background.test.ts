import { randomUUIDv7 } from "node:crypto";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ActivityRecord, ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { claudeCode } from "../src/harness/claude-code.ts";
import { codex } from "../src/harness/codex.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import {
  claudeModel,
  codexModel,
  FAKE_CLAUDE,
  FAKE_CODEX,
  readLog,
  tempFolder,
  toolResults,
} from "./agents.ts";
import { sendTo, settle, transcript } from "./chats.ts";
import { fakeClaude } from "./fixtures/fake-claude-query.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const CODEX_LOG = join(mkdtempSync(join(tmpdir(), "nyte-fake-codex-")), "codex.jsonl");
const HOOK_BASE = { session_id: "session", transcript_path: "", cwd: "" };

const fake = fakeClaude();
let rig: Rig;

beforeAll(async () => {
  rig = await startRig((link) => [
    harnessEngine({
      link,
      env: { ...process.env, FAKE_CODEX_LOG: CODEX_LOG },
      harnesses: [
        claudeCode({ executable: FAKE_CLAUDE, query: fake.query, uid: () => 501 }),
        codex({ executable: FAKE_CODEX }),
      ],
      log: () => undefined,
    }),
  ]);
  await rig.published((published) =>
    ["claude-code", "codex-cli"].every((id) => published.some((provider) => provider.id === id)),
  );
}, SERVER_START_MS);

afterAll(() => rig.stop());

async function readChild(chat: IdChat, title: string): Promise<ChatsRow> {
  let found: ChatsRow | undefined;

  await expect
    .poll(async () => {
      const { chats } = await rig.server.call("chats.list", { parent: chat });

      found = chats.find((row) => row.title === title);

      return found?.title;
    })
    .toBe(title);
  if (found === undefined) throw new Error(`${title} has no chat.`);

  return found;
}

const readStatus = async (chat: IdChat, title: string): Promise<string> =>
  (await readChild(chat, title)).status ?? "completed";

async function stopRun(chat: IdChat): Promise<void> {
  const { runs } = await rig.server.call("chats.read", { chat });

  await rig.server.call("runs.stop", { chat, run: runs[0]?.id ?? "run_" });
  expect((await rig.server.call("chats.read", { chat })).runs[0]?.status).toBe("stopped");
}

test("a subagent Claude Code waits on works in a chat of its own, which its call links to", async () => {
  const folder = tempFolder();
  const { chat, events } = await rig.newChat({ model: claudeModel(), folder });
  const waiting = fake.waiting();

  await sendTo(rig.server, chat, "subagent");
  await waiting;
  const child = await readChild(chat, "Look around");

  await expect
    .poll(async () => transcript(rig.server, child.id))
    .toEqual([
      "user: Read the app",
      `assistant: read ${JSON.stringify({ path: join(folder, "src", "app.ts") })}`,
      "tool ok: the app",
    ]);
  expect(await readStatus(chat, "Look around")).toBe("running");
  fake.release();

  const { landed, run } = await settle(rig.server, chat, events);

  expect(run.status).toBe("completed");
  expect(landed).toEqual([
    "user: subagent",
    'assistant: delegate {"title":"Look around","task":"Read the app"}',
    "tool ok: Looked around.",
  ]);
  expect((await toolResults(rig, chat)).at(-1)?.child).toBe(child.id);
  await expect.poll(() => readStatus(chat, "Look around")).toBe("completed");
  expect((await transcript(rig.server, child.id)).at(-1)).toBe("assistant: Looked around.");
});

async function backgroundRows(
  chat: IdChat,
  ready: (rows: readonly ActivityRecord[]) => boolean,
): Promise<readonly ActivityRecord[]> {
  for await (const { records } of rig.server.watch(
    "activity.watch",
    {},
    { signal: AbortSignal.any([rig.signal, AbortSignal.timeout(10_000)]) },
  )) {
    const rows = records
      .filter((row) => row.chat === chat)
      .toSorted((left, right) => (left.title ?? "").localeCompare(right.title ?? ""));

    if (ready(rows)) return rows;
  }

  throw new Error("activity.watch ended before the rows were shown.");
}

test("Claude's own subagents work on in their chats after the reply, and their reports start a run", async () => {
  const folder = tempFolder();
  const notes = join(folder, "notes.txt");

  writeFileSync(notes, "alpha\nbeta\n");
  const { chat, events } = await rig.newChat({ model: claudeModel(), folder });
  const asked = await rig.ask(chat, events, "run agents");
  const session = fake.sessions.at(-1);

  if (session === undefined) throw new Error("Claude Code wasn't started.");
  expect(asked.run.status).toBe("completed");
  expect(asked.landed.filter((line) => line.startsWith("tool"))).toEqual([
    "tool ok: Working in the background.",
    "tool ok: Working in the background.",
  ]);
  expect(asked.landed.at(-1)).toBe("assistant: Both are working.");

  const parser = await readChild(chat, "Parser");
  const wrapper = await readChild(chat, "Wrapper");

  expect([parser.status, wrapper.status]).toEqual(["running", "running"]);
  expect((await toolResults(rig, chat)).map((message) => message.child)).toEqual([
    parser.id,
    wrapper.id,
  ]);

  await stopRun(wrapper.id);
  await expect.poll(() => session.stoppedTasks).toEqual(["task_b"]);
  expect(await readStatus(chat, "Wrapper")).toBe("stopped");

  const inner = (type: string, content: Record<string, unknown>) => ({
    type,
    agent_id: "task_a",
    parent_tool_use_id: "a_call_of_another_process",
    message: { content: [content] },
  });
  const input = { command: "sed -i s/beta/BETA/ notes.txt" };

  session.sends(inner("assistant", { type: "tool_use", id: "inner", name: "Bash", input }));
  writeFileSync(notes, "alpha\nBETA\n");
  await session.hook({
    ...HOOK_BASE,
    hook_event_name: "PostToolUse",
    tool_input: input,
    agent_id: "task_a",
    tool_name: "Bash",
    tool_use_id: "inner",
    tool_response: {
      bashEditDiff: {
        files: [
          {
            filePath: notes,
            hunks: [{ newStart: 1, newLines: 2, lines: [" alpha", "-beta", "+BETA"] }],
          },
        ],
      },
    },
  });
  session.sends(
    inner("user", { type: "tool_result", tool_use_id: "inner", content: "" }),
    inner("assistant", { type: "text", text: "The parser is faster." }),
    {
      type: "system",
      subtype: "task_notification",
      task_id: "task_a",
      status: "completed",
      summary: "The parser is faster.",
    },
  );
  session.wakes("The parser is done.");
  const reported = await settle(rig.server, chat, events);
  const edited = [expect.objectContaining({ path: notes, added: 1, removed: 1 })];

  expect(reported.run.status).toBe("completed");
  expect(reported.landed.slice(asked.landed.length)).toEqual([
    'assistant: await {"title":"Parser"}',
    "tool ok: The parser is faster.",
    "assistant: The parser is done.",
  ]);
  const report = (await toolResults(rig, chat)).at(-1);

  expect([report?.child, report?.edits]).toEqual([parser.id, undefined]);
  await expect.poll(() => readStatus(chat, "Parser")).toBe("completed");
  expect((await toolResults(rig, parser.id)).map((message) => message.edits)).toEqual([edited]);
  expect((await transcript(rig.server, parser.id)).at(-1)).toBe("assistant: The parser is faster.");

  session.sends({
    type: "system",
    subtype: "task_started",
    task_id: "task_a",
    task_type: "local_agent",
    tool_use_id: "call_that_resumed_it",
    description: "Parser",
    is_backgrounded: true,
  });
  await expect.poll(() => readStatus(chat, "Parser")).toBe("running");
  session.sends(inner("assistant", { type: "text", text: "And tidier." }), {
    type: "system",
    subtype: "task_notification",
    task_id: "task_a",
    status: "completed",
    summary: "And tidier.",
  });
  session.wakes("It is tidier too.");
  session.wakes("Nothing is left.");
  expect((await settle(rig.server, chat, events)).run.status).toBe("completed");
  expect((await settle(rig.server, chat, events)).landed.slice(-2)).toEqual([
    "assistant: It is tidier too.",
    "assistant: Nothing is left.",
  ]);
  await expect.poll(() => readStatus(chat, "Parser")).toBe("completed");
  expect((await transcript(rig.server, parser.id)).at(-1)).toBe("assistant: And tidier.");
  expect((await rig.server.call("chats.list", { parent: chat })).chats).toHaveLength(2);

  const { landed } = await rig.ask(chat, events, "and now?");

  expect(landed.at(-1)).toBe("assistant: Answered: and now?");
  expect(fake.sessions.at(-1)).toBe(session);
});

test("a command and a workflow Claude leaves working show until they end, each agent of the workflow in a chat", async () => {
  const folder = tempFolder();
  const { chat, events } = await rig.newChat({ model: claudeModel(), folder });
  const asked = await rig.ask(chat, events, "leave work");
  const session = fake.sessions.at(-1);
  const rows = (shown: readonly ActivityRecord[]) =>
    shown.map(({ app, title, state, msg }) => [app, title, state, msg]);

  if (session === undefined) throw new Error("Claude Code wasn't started.");
  expect(asked.landed).toContain('assistant: delegate {"title":"Check it all","background":true}');
  expect(rows(await backgroundRows(chat, (shown) => shown.length === 2))).toEqual([
    ["subagent", "Check it all", "working", undefined],
    ["job", "Dev server", "working", undefined],
  ]);

  const agent = (state: string) => ({
    type: "workflow_agent",
    index: 1,
    label: "one",
    phaseTitle: "Lint",
    agentId: "agent_one",
    promptPreview: "Run the linter",
    startedAt: 1,
    state,
  });
  const says = (...content: Record<string, unknown>[]): string =>
    `${JSON.stringify({ type: "assistant", message: { content } })}\n`;
  const log = join(folder, "agent-agent_one.jsonl");

  writeFileSync(
    log,
    says({ type: "tool_use", id: "lint", name: "Bash", input: { command: "lint" } }),
  );
  session.sends({
    type: "system",
    subtype: "task_progress",
    task_id: "task_flow",
    workflow_progress: [agent("start"), { ...agent("start"), index: 2, agentId: undefined }],
  });
  const one = await readChild(chat, "Lint: one");

  appendFileSync(
    log,
    `${JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "lint", content: "clean" }] } })}\n`,
  );
  appendFileSync(log, says({ type: "text", text: "All clean." }));
  await session.hook({
    ...HOOK_BASE,
    hook_event_name: "SubagentStop",
    stop_hook_active: false,
    agent_transcript_path: log,
    agent_type: "workflow-subagent",
    agent_id: "agent_one",
    last_assistant_message: "All clean.",
  });
  session.sends(
    {
      type: "system",
      subtype: "task_notification",
      task_id: "task_flow",
      status: "completed",
      summary: "Dynamic workflow completed",
      workflow_progress: [agent("done")],
    },
    {
      type: "system",
      subtype: "background_tasks_changed",
      tasks: [{ task_id: "task_cmd", task_type: "local_bash", description: "Dev server" }],
    },
  );
  session.wakes("The checks pass.");
  const reported = await settle(rig.server, chat, events);

  expect(reported.landed.slice(asked.landed.length)).toEqual([
    'assistant: await {"title":"Check it all"}',
    "tool ok: one: All clean.",
    "assistant: The checks pass.",
  ]);
  await expect.poll(() => readStatus(chat, "Lint: one")).toBe("completed");
  expect(await transcript(rig.server, one.id)).toEqual([
    "user: Run the linter",
    'assistant: shell {"command":"lint"}',
    "tool ok: clean",
    "assistant: All clean.",
  ]);
  const [flow, server] = await backgroundRows(chat, (shown) =>
    shown.some((row) => row.state === "done"),
  );

  expect(rows(flow === undefined ? [] : [flow])).toEqual([
    ["subagent", "Check it all", "done", "1 of 1 agent done"],
  ]);
  await rig.server.call("activity.act", { id: server?.id ?? "", action: "stop" });
  await expect.poll(() => session.stoppedTasks).toEqual(["task_cmd"]);
  session.sends(
    {
      type: "system",
      subtype: "task_notification",
      task_id: "task_cmd",
      status: "stopped",
      summary: "Stopped.",
    },
    { type: "system", subtype: "background_tasks_changed", tasks: [] },
  );
  await backgroundRows(chat, (shown) => shown.length === 1);
});

test("stopping Claude's reply leaves its background work going, and its report still starts a run", async () => {
  const { chat, events } = await rig.newChat({ model: claudeModel(), folder: tempFolder() });
  const waiting = fake.waiting();

  await sendTo(rig.server, chat, "leave work then wait");
  const session = await waiting;

  await backgroundRows(chat, (shown) => shown.length === 2);
  await stopRun(chat);
  await settle(rig.server, chat, events);
  expect(session.interrupts).toBe(1);
  expect(session.closed).toBe(false);

  session.sends(
    {
      type: "system",
      subtype: "task_notification",
      task_id: "task_cmd",
      status: "completed",
      summary: "Exit code 0",
    },
    {
      type: "system",
      subtype: "background_tasks_changed",
      tasks: [{ task_id: "task_flow", task_type: "local_workflow", description: "Check it all" }],
    },
  );
  session.wakes("The command ended.");
  const reported = await settle(rig.server, chat, events);

  expect(reported.run.status).toBe("completed");
  expect(reported.landed.slice(-3)).toEqual([
    'assistant: job {"id":"Dev server"}',
    "tool ok: Exit code 0",
    "assistant: The command ended.",
  ]);
});

test("a Codex subagent works on in its own chat, and its report and a command's end each start a run", async () => {
  const folder = tempFolder();
  const { chat, events } = await rig.newChat({ model: codexModel(), folder });
  const asked = await rig.ask(chat, events, "run a team");

  expect(asked.landed).toEqual([
    "user: run a team",
    'assistant: delegate {"title":"Fix parser"}',
    "tool ok: Working in the background.",
    `assistant: shell ${JSON.stringify({ command: "/bin/zsh -lc 'pnpm dev'", cwd: folder })}`,
    "tool ok: Running in the background.\n",
    "assistant: They are working.",
  ]);
  const child = await readChild(chat, "Fix parser");

  expect([child.status, child.model?.id]).toEqual(["running", "fake-max"]);
  expect((await toolResults(rig, chat))[0]?.child).toBe(child.id);
  await backgroundRows(chat, (rows) =>
    rows.some((row) => row.app === "job" && row.title === "pnpm dev" && row.state === "working"),
  );

  const reported = await settle(rig.server, chat, events);

  expect(reported.landed[0]).toBe(`user from ${child.id}: The parser is fixed.`);
  expect(reported.landed.at(-1)).toBe("assistant: Answered: The parser is fixed.");
  expect(await readStatus(chat, "Fix parser")).toBe("completed");
  expect((await toolResults(rig, child.id)).map((message) => message.edits)).toEqual([
    [expect.objectContaining({ path: join(folder, "parser.txt"), status: "added" })],
  ]);

  const ended = await settle(rig.server, chat, events);

  expect(ended.landed[0]).toContain("pnpm dev\nlistening");
  expect(ended.run.status).toBe("completed");
});

test("a report Codex waited for isn't sent to it again", async () => {
  const { chat, events } = await rig.newChat({ model: codexModel(), folder: tempFolder() });
  const { landed } = await rig.ask(chat, events, "wait for a team");
  const child = await readChild(chat, "Fix parser");

  expect(landed.slice(-3)).toEqual([
    'assistant: await {"title":"Fix parser"}',
    "tool ok: The parser is fixed.",
    "assistant: It is fixed.",
  ]);
  expect((await toolResults(rig, chat)).at(-1)?.child).toBe(child.id);
  await expect.poll(() => readStatus(chat, "Fix parser")).toBe("completed");
  expect((await rig.server.call("chats.read", { chat })).runs).toHaveLength(1);
});

test("a Codex subagent's message to the main agent leaves the answer in the chat and the subagent completed", async () => {
  const { chat, events } = await rig.newChat({ model: codexModel(), folder: tempFolder() });
  const { landed } = await rig.ask(chat, events, "a team to message root");
  const child = await readChild(chat, "Fix parser");

  expect(landed.slice(-3)).toEqual([
    'assistant: await {"title":"Fix parser"}',
    "tool ok: The parser is fixed.",
    "assistant: The team is done.",
  ]);
  expect((await toolResults(rig, chat)).at(-1)?.child).toBe(child.id);
  await expect.poll(() => readStatus(chat, "Fix parser")).toBe("completed");
  expect((await rig.server.call("chats.list", { parent: chat })).chats).toHaveLength(1);
  expect((await rig.server.call("chats.list", { parent: child.id })).chats).toEqual([]);
  expect((await rig.server.call("chats.read", { chat })).runs).toHaveLength(1);
});

test("a Codex subagent that ends while Codex refuses the next prompt keeps its outcome, and its report starts a run", async () => {
  const { chat, events } = await rig.newChat({ model: codexModel(), folder: tempFolder() });

  await rig.ask(chat, events, "leave a team");
  const child = await readChild(chat, "Fix parser");
  const refused = await rig.ask(chat, events, "refuse");

  expect(refused.run.status).toBe("failed");
  await expect.poll(() => readStatus(chat, "Fix parser")).toBe("completed");
  const reported = await settle(rig.server, chat, events);

  expect(reported.landed[0]).toBe(`user from ${child.id}: The parser is fixed.`);
});

test("stopping Codex ends the command it waits on and leaves its subagent, whose report goes with the next message", async () => {
  const { chat, events } = await rig.newChat({ model: codexModel(), folder: tempFolder() });

  await sendTo(rig.server, chat, "stop a team");
  await readChild(chat, "Fix parser");
  for (;;) {
    const { live } = await events.next();

    if (live?.items.some((item) => item.name === "shell")) break;
  }
  await stopRun(chat);
  await settle(rig.server, chat, events);
  expect(
    readLog(CODEX_LOG).findLast((sent) => sent.method === "thread/backgroundTerminals/terminate")
      ?.params?.["processId"],
  ).toBe("awaited");
  await expect
    .poll(async () => (await rig.server.call("chats.read", { chat })).inbox.map(({ text }) => text))
    .toEqual(["Still fixed it."]);
  expect((await rig.server.call("chats.read", { chat })).runs).toHaveLength(1);
  await sendTo(rig.server, chat, "and now?");
  const reported = await settle(rig.server, chat, events);

  expect(reported.landed).toContainEqual(
    expect.stringMatching(/^user from chat_.*: Still fixed it\.$/u),
  );
});

test("a Codex subagent and a command it left can each be stopped alone", async () => {
  const { chat, events } = await rig.newChat({ model: codexModel(), folder: tempFolder() });

  await rig.ask(chat, events, "leave a team");
  const child = await readChild(chat, "Fix parser");
  const [job] = await backgroundRows(chat, (rows) => rows.length === 1);
  await stopRun(child.id);
  await rig.server.call("activity.act", { id: job?.id ?? "", action: "stop" });
  await backgroundRows(chat, (rows) => rows.length === 0);
  expect(await readStatus(chat, "Fix parser")).toBe("stopped");
  expect((await rig.server.call("chats.read", { chat })).runs).toHaveLength(1);
});

test("compacting Claude's context leaves its background work going, and new limits are listed as they come", async () => {
  const { chat, events } = await rig.newChat({ model: claudeModel(), folder: tempFolder() });

  await rig.ask(chat, events, "leave work");
  const session = fake.sessions.at(-1);
  const listed = rig.published((published) =>
    published.some(
      ({ id, limits }) => id === "claude-code" && (limits?.windows[0]?.used_percent ?? 0) > 1,
    ),
  );

  await rig.server.call("chats.compact", { chat, id: `entry_${randomUUIDv7()}` });
  await settle(rig.server, chat, events);
  expect(session?.closed).toBe(false);
  expect(await backgroundRows(chat, (rows) => rows.length === 2)).toHaveLength(2);
  session?.sends({ type: "rate_limit_event", rate_limit_info: { status: "allowed" } });
  await listed;
});

test("the summary Codex wrote goes back into its thread once it has compacted", async () => {
  const { chat, events } = await rig.newChat({ model: codexModel(), folder: tempFolder() });

  await rig.ask(chat, events, "hello");
  await rig.server.call("chats.compact", {
    chat,
    id: `entry_${randomUUIDv7()}`,
    instructions: "Keep the numbers.",
  });
  await settle(rig.server, chat, events);
  const sent = readLog(CODEX_LOG).slice(-2);

  expect(sent.map(({ method }) => method)).toEqual(["thread/compact/start", "thread/inject_items"]);
  expect(JSON.stringify(sent[1]?.params)).toContain("What Codex kept: ");
});
