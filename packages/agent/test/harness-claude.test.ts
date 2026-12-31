import type { ChatsEntry, StoreUsage } from "@nyte-ai/sdk/server";
import { afterEach, expect, test, vi } from "vitest";
import { agentWriter, summaryWriter } from "../src/agents/writer.ts";
import { claudeCode } from "../src/harness/claude-code.ts";
import type { ClaudeQuery } from "../src/harness/claude-code.ts";
import { claudeEnv } from "../src/harness/claude-env.ts";
import type {
  HarnessSession,
  NativeResume,
  SubagentEnd,
  TurnSink,
} from "../src/harness/harness.ts";
import { record as asRecord } from "../src/read.ts";
import { FAKE_CLAUDE, tempFolder } from "./agents.ts";
import { fakeClaude } from "./fixtures/fake-claude-query.ts";
import type { FakeClaudeSession } from "./fixtures/fake-claude-query.ts";

const fake = fakeClaude();
const ENTRY: ChatsEntry = {
  id: "entry_1",
  number: 1,
  run: "run_1",
  created_at: "",
  message: { role: "assistant", parts: [] },
};

afterEach(() => vi.restoreAllMocks());

interface Recorder {
  readonly said: string[];
  readonly usages: StoreUsage[];
  readonly sink: TurnSink;
}

function record(mode: "chat" | "summary" = "chat"): Recorder {
  const said: string[] = [];
  const usages: StoreUsage[] = [];
  const writer =
    mode === "summary"
      ? summaryWriter({ progress: () => undefined })
      : agentWriter({
          progress: () => undefined,
          async append(parts, usage) {
            for (const part of parts) said.push(part.text ?? part.type);
            if (usage !== undefined) usages.push(usage);

            return ENTRY;
          },
          async result({ text }) {
            said.push(`result: ${text}`);

            return ENTRY;
          },
          compact: async () => ENTRY,
          spend: async (usage) => void usages.push(usage),
        });

  return {
    said,
    usages,
    sink: {
      writer,
      ask: async () => ({ dismiss: true }),
      askQuestions: async () => ({ dismiss: true }),
      retrying: () => undefined,
      progress: () => undefined,
      reportJob: () => undefined,
    },
  };
}

test("a session is named by what Claude Code saved, skipping fork titles and other config dirs", async () => {
  const saved = [{ customTitle: "Old chat (fork)" }, { customTitle: "Fetch timeout" }];
  const read = vi.fn(async () => saved.shift());
  const cwd = tempFolder();
  const openWith = (env: NodeJS.ProcessEnv): Promise<HarnessSession> =>
    claudeCode({
      executable: FAKE_CLAUDE,
      query: fake.query,
      sessionInfo: read,
      uid: () => 501,
    }).open({ cwd, env, model: { id: "haiku", modes: [] }, log: () => undefined });
  const session = await openWith({ ...process.env });

  await session.prompt({ text: "hello", images: [] }, record().sink);
  vi.useFakeTimers();
  try {
    const title = session.title?.({ system: "", text: "" }, new AbortController().signal);

    await vi.advanceTimersByTimeAsync(1000);
    expect(await title).toBe("Fetch timeout");
  } finally {
    vi.useRealTimers();
  }
  expect(read).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledWith(session.id, { dir: cwd });
  await session.close();

  const elsewhere = await openWith({ ...process.env, CLAUDE_CONFIG_DIR: tempFolder() });

  expect(elsewhere.title).toBeUndefined();
  await elsewhere.close();
});

interface Chat {
  readonly said: string[];
  readonly ended: SubagentEnd[];
}

async function open(
  query: ClaudeQuery = fake.query,
  resume?: NativeResume,
): Promise<{
  readonly session: HarnessSession;
  readonly claude: FakeClaudeSession;
  readonly chats: Chat[];
  readonly ended: Promise<void>;
  readonly woke: Promise<void>;
}> {
  const chats: Chat[] = [];
  const firstEnd = Promise.withResolvers<void>();
  const woke = Promise.withResolvers<void>();
  const session = await claudeCode({ executable: FAKE_CLAUDE, query, uid: () => 501 }).open({
    cwd: tempFolder(),
    env: process.env,
    resume,
    model: { id: "haiku", modes: [] },
    events: {
      subagent() {
        const { said, sink } = record();
        const ended: SubagentEnd[] = [];

        chats.push({ said, ended });

        return {
          writer: sink.writer,
          opened: Promise.resolve(undefined),
          end(end) {
            ended.push(end);
            void sink.writer.finish();
            firstEnd.resolve();
          },
        };
      },
      background: () => undefined,
      commandEnded: () => undefined,
      limits: () => undefined,
      woke: woke.resolve,
    },
    log: () => undefined,
  });
  const claude = fake.sessions.at(-1);

  if (claude === undefined) throw new Error("Claude Code wasn't started.");

  return { session, claude, chats, ended: firstEnd.promise, woke: woke.promise };
}

async function ask(session: HarnessSession, text: string): Promise<string[]> {
  const { said, sink } = record();

  await session.prompt({ text, images: [] }, sink);
  await sink.writer.finish();

  return said;
}

const system = (subtype: string, fields: Record<string, unknown>) => ({
  type: "system",
  subtype,
  task_id: "task_a",
  ...fields,
});

const started = system("task_started", {
  task_type: "local_agent",
  description: "Parser",
  is_backgrounded: true,
});

const listed = (...tasks: string[]) =>
  system("background_tasks_changed", {
    tasks: tasks.map((task_id) => ({
      task_id,
      run_id: "1",
      task_type: "local_agent",
      description: "Parser",
    })),
  });

const reported = system("task_notification", { status: "completed", summary: "It is faster." });
const REPORT = ["tool_call", "result: It is faster."];

test("closing a session ends the prompt stream even if Claude waits for input to end", async () => {
  const ended = vi.fn();
  const { session, claude } = await open((params) => {
    const run = fake.query(params);
    return {
      ...run,
      close() {},
      async *[Symbol.asyncIterator]() {
        yield* run;
        ended();
      },
    };
  });
  vi.useFakeTimers();
  try {
    const closing = session.close();
    await vi.runAllTimersAsync();
    await closing;
    expect(ended).toHaveBeenCalledOnce();
    expect(claude.prompts).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

test("empty Claude deltas keep the final text and a streamed block appears once", async () => {
  const { session, claude, woke } = await open();
  const message = { id: "mixed" };
  const stream = (event: object) => ({ type: "stream_event", event });
  claude.sends(
    stream({ type: "message_start", message }),
    stream({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "Plan." } }),
    stream({ type: "content_block_delta", delta: { type: "text_delta", text: "" } }),
    {
      type: "assistant",
      message: {
        ...message,
        content: [
          { type: "thinking", thinking: "Plan." },
          { type: "text", text: "Done." },
        ],
      },
    },
    { type: "result", subtype: "success" },
  );
  await woke;
  const { said, sink } = record();
  try {
    await session.follow?.(sink);
    await sink.writer.finish();
    expect(said).toEqual(["Plan.", "Done."]);
  } finally {
    await session.close();
  }
});

test("Stop takes back a steered message Claude hasn't taken up", async () => {
  const { session, claude } = await open();
  const waiting = fake.waiting();
  const asked = ask(session, "sleep");

  await waiting;
  await session.steer({ text: "and this", images: [] });
  await claude.took(2);
  await session.interrupt();
  await asked;

  expect((await ask(session, "next")).filter((line) => line.startsWith("Answered"))).toEqual([
    "Answered: next",
  ]);
  await session.close();
});

test("Stop ends the turn of a steered message Claude took up before it could be taken back", async () => {
  let taken: Promise<unknown> = Promise.resolve();
  const { session, claude } = await open((params) => {
    const run = fake.query(params);

    return {
      ...run,
      async cancelAsyncMessage(uuid) {
        await taken;

        return (await run.cancelAsyncMessage?.(uuid)) === true;
      },
    };
  });
  const waiting = fake.waiting();
  const asked = ask(session, "sleep");

  await waiting;
  await session.steer({ text: "sleep on", images: [] });
  await claude.took(2);
  taken = fake.waiting();
  await session.interrupt();
  await asked;

  expect(claude.interrupts).toBe(2);
  expect(session.awake).toBe(false);
  expect((await ask(session, "next")).at(-1)).toBe("Answered: next");
  await session.close();
});

test("a session is busy while Claude has a report to answer, though not for good", async () => {
  const { session, claude, ended } = await open();

  claude.sends(started, reported);
  await ended;
  expect(session.busy).toBe(true);
  const now = Date.now();

  vi.spyOn(Date, "now").mockReturnValue(now + 10 * 60_000);
  expect(session.busy).toBe(false);
  expect(await ask(session, "next")).toEqual(expect.arrayContaining(REPORT));
  await session.close();
});

test("compacting leaves a report and a turn Claude began by itself to be followed", async () => {
  const { session, claude, woke } = await open();
  const message = { id: "own" };

  claude.sends(started, reported, {
    type: "stream_event",
    event: { type: "message_start", message },
  });
  await woke;
  const compacted = session.compact?.("", "", record("summary").sink);

  claude.sends(
    {
      type: "assistant",
      message: { ...message, content: [{ type: "text", text: "Parser is done." }] },
    },
    { type: "result", subtype: "success", origin: { kind: "task-notification" } },
  );
  expect(await compacted).toContain("What Claude kept");
  expect(session.awake).toBe(true);

  const { said, sink } = record();

  await session.follow?.(sink);
  await sink.writer.finish();
  expect(said).toEqual([...REPORT, "Parser is done."]);
  expect(session.awake).toBe(false);
  await session.close();
});

test("stopping a compaction that waits leaves the turn Claude began by itself going", async () => {
  const { session, claude, woke } = await open((params) => ({
    ...fake.query({ ...params, prompt: new ReadableStream() }),
    cancelAsyncMessage: async () => true,
  }));
  const message = { id: "own" };

  claude.sends({ type: "stream_event", event: { type: "message_start", message } });
  await woke;
  const compacted = session.compact?.("", "", record("summary").sink);

  await session.interrupt();
  expect(await compacted).toBe("");
  expect(claude.interrupts).toBe(0);
  claude.sends(
    { type: "assistant", message: { ...message, content: [{ type: "text", text: "Done." }] } },
    { type: "result", subtype: "success", origin: { kind: "task-notification" } },
  );
  const { said, sink } = record();

  await session.follow?.(sink);
  await sink.writer.finish();
  expect(said).toEqual(["Done."]);
  await session.close();
});

test("a cancel that answers once the compaction is over doesn't interrupt the next prompt", async () => {
  const cancelled = Promise.withResolvers<boolean>();
  const { session, claude } = await open((params) => ({
    ...fake.query(params),
    cancelAsyncMessage: () => cancelled.promise,
  }));
  const compacted = session.compact?.("", "", record("summary").sink);
  const interrupted = session.interrupt();

  await compacted;
  const waiting = fake.waiting();
  const asked = ask(session, "sleep");

  await waiting;
  cancelled.resolve(false);
  await interrupted;
  expect(claude.interrupts).toBe(0);
  await session.interrupt();
  await asked;
  await session.close();
});

test("a subagent that goes on while it is still live keeps its chat", async () => {
  const { session, claude, chats } = await open();

  claude.sends(started, started, {
    type: "assistant",
    agent_id: "task_a",
    parent_tool_use_id: "call",
    message: { content: [{ type: "text", text: "Going on." }] },
  });
  claude.sends(reported);
  await ask(session, "next");

  expect(chats).toEqual([{ said: ["Going on."], ended: [{ error: undefined, told: true }] }]);
  await session.close();
});

test("the late end of a subagent's earlier run doesn't end the one it is in", async () => {
  const { session, claude, chats } = await open();

  claude.sends(
    { ...started, run_id: "1" },
    listed("task_a"),
    { ...started, run_id: "2" },
    { ...reported, run_id: "1", summary: "Half of it." },
    listed(),
    { ...reported, run_id: "2" },
  );

  expect(await ask(session, "next")).toEqual(expect.arrayContaining(REPORT));
  expect(chats.map(({ ended }) => ended.length)).toEqual([1]);
  await session.close();
});

test("a subagent that leaves Claude's list without a report ends", async () => {
  const { session, claude, chats } = await open();

  claude.sends(listed("task_a"), started, listed());
  await ask(session, "next");

  expect(chats.map(({ ended }) => ended)).toEqual([
    [{ error: "It ended before it finished.", told: true }],
  ]);
  expect(session.busy).toBe(false);
  await session.close();
});

test("tracks root chain UUIDs without compact_boundary or subagents, forks via resumeSessionAt, and establishes a resumed cost baseline", async () => {
  const { session, claude } = await open();

  await ask(session, "hello");
  expect(session.at).toMatch(/^uuid-/u);
  const firstAt = session.at;

  claude.sends(
    { type: "system", subtype: "compact_boundary", uuid: "uuid-boundary" },
    {
      type: "assistant",
      uuid: "uuid-subagent",
      parent_tool_use_id: "call_1",
      message: { content: [{ type: "text", text: "Sub." }] },
    },
  );
  await ask(session, "still root");
  expect(session.at).not.toBe("uuid-boundary");
  expect(session.at).not.toBe("uuid-subagent");
  expect(session.at).not.toBe(firstAt);

  const forked = await open(fake.query, {
    kind: "fork",
    session: session.id ?? "s1",
    at: firstAt ?? "u1",
  });

  expect(forked.claude.options).toMatchObject({
    resume: session.id,
    resumeSessionAt: firstAt,
    forkSession: true,
  });
  expect(forked.session.id).not.toBe(session.id);

  const totals = [1.5, 1.75];
  const { session: resumed } = await open(
    (params) => {
      const run = fake.query(params);

      return {
        ...run,
        async *[Symbol.asyncIterator]() {
          for await (const raw of run) {
            const msg = asRecord(raw);

            yield msg?.["type"] === "result"
              ? { ...msg, model_usage_since_last_result: undefined, total_cost_usd: totals.shift() }
              : raw;
          }
        },
      };
    },
    { kind: "continue", session: "resumed-1" },
  );
  const firstRec = record();
  const secondRec = record();

  await resumed.prompt({ text: "one", images: [] }, firstRec.sink);
  await firstRec.sink.writer.finish();
  expect(firstRec.usages.at(-1)?.cost).toBeUndefined();
  await resumed.prompt({ text: "two", images: [] }, secondRec.sink);
  await secondRec.sink.writer.finish();
  expect(secondRec.usages.at(-1)?.cost).toBeCloseTo(0.25);

  expect(
    claudeEnv({ CLAUDE_CODE_RESUME_INTERRUPTED_TURN: "1" })["CLAUDE_CODE_RESUME_INTERRUPTED_TURN"],
  ).toBeUndefined();
  await session.close();
  await forked.session.close();
  await resumed.close();
});
