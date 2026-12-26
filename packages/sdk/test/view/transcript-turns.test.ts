import type { ChatsRunView, ChatsStep, ChatsTurn } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import {
  promptSpans,
  turnGroupKey,
  transcriptTurns,
  waitingLabel,
} from "../../src/view/transcript-turns.ts";
import type { TurnSteps, TurnView } from "../../src/view/transcript-turns.ts";
import { visitBoundary } from "../../src/view/transcript-unread.ts";

const AT = "2026-12-11T16:58:01.000Z";

function turn(id: string, run: string, extra: Partial<ChatsTurn> = {}): ChatsTurn {
  return { id, run, created_at: AT, sequence: "1", text: id, work: {}, steps: [], ...extra };
}

function run(id: string, status: ChatsRunView["status"]): ChatsRunView {
  return { id, status, created_at: AT };
}

function steps(...list: ChatsStep[]): TurnSteps {
  return { status: "ready", data: { steps: list } };
}

const thought: ChatsStep = {
  key: "think:1",
  entry: "entry_t",
  created_at: AT,
  kind: "thinking",
  text: "Look around",
};

const reply: ChatsStep = {
  key: "text:1",
  entry: "entry_r",
  created_at: AT,
  sequence: "7",
  kind: "text",
  text: "Here is what I found.",
};

test("the live row says what the run waits on, but not an agent its row already shows", () => {
  const shown = new Set(["chat_task"]);

  expect(waitingLabel({ on: "owner" }, shown)).toBe("Waiting for your answer");
  expect(waitingLabel({ on: "subagent", chat: "chat_other", title: "Count files" }, shown)).toBe(
    "Waiting on Count files",
  );
  expect(waitingLabel({ on: "subagent", chat: "chat_task", title: "Fix it" }, shown)).toBe(
    undefined,
  );
  expect(waitingLabel({ on: "subagent", chat: "chat_other" }, shown)).toBe("Waiting on subagent");
  expect(waitingLabel(undefined, shown)).toBe(undefined);
});

test("only the latest turn of a going run works and takes the live items", () => {
  const [first, second] = transcriptTurns({
    turns: [turn("entry_1", "run_1"), turn("entry_2", "run_2")],
    runs: [run("run_1", "completed"), run("run_2", "running")],
    work: new Map([
      ["entry_1", steps(thought)],
      ["entry_2", steps()],
    ]),
    live: { run: "run_2", items: [{ id: "reply_live", kind: "text", text: "Writ" }] },
  });

  expect(first?.working).toBe(false);
  expect(first?.live.grouped).toBe(false);
  expect(first?.parts.map((part) => part.id)).toEqual(["think:1"]);
  expect(second?.working).toBe(true);
  expect(second?.groups).toMatchObject([{ kind: "response" }]);
  expect(second?.live).toMatchObject({ grouped: false, planning: true, writing: true });
});

test("a running tool holds the planning clock, though text written before it is still live", () => {
  const [only] = transcriptTurns({
    turns: [turn("entry_1", "run_1")],
    runs: [run("run_1", "running")],
    work: new Map([["entry_1", steps()]]),
    live: {
      run: "run_1",
      items: [
        { id: "reply_live", kind: "text", text: "Now the edit" },
        { id: "call_1", kind: "tool", text: "", name: "edit" },
      ],
    },
  });

  expect(only?.live).toMatchObject({ grouped: true, planning: false });
  expect(only?.parts.at(-1)).toMatchObject({ class: { kind: "pending", tool: "edit" } });
});

test("a working turn whose last part is a step group leads its live row with the group", () => {
  const [only] = transcriptTurns({
    turns: [turn("entry_1", "run_1")],
    runs: [run("run_1", "running")],
    work: new Map([["entry_1", steps(thought)]]),
    live: undefined,
  });

  expect(only?.live).toMatchObject({ grouped: true, planning: true });
});

test("a turn's replies carry their sequences and rows, with its answer last", () => {
  const [only] = transcriptTurns({
    turns: [
      turn("entry_1", "run_1", {
        answer: { id: "entry_a", created_at: AT, sequence: "9", text: "Done." },
      }),
    ],
    runs: [run("run_1", "completed")],
    work: new Map([["entry_1", steps(reply)]]),
    live: undefined,
  });

  expect(only?.replies).toEqual([
    { id: "text:1", at: 7, row: "response:entry_1+text:0" },
    { id: "entry_a", at: 9, row: "answer:entry_a" },
  ]);
});

test("a message says who it is from: the owner, an agent, a report, a job's end or a late answer", () => {
  const views = transcriptTurns({
    turns: [
      turn("entry_1", "run_1"),
      turn("entry_2", "run_1", { from: "chat_child", end: "failed" }),
      turn("entry_3", "run_2", { answers: { question: "Which branch?" } }),
      turn("entry_4", "run_2", { job: { id: "term_1", command: "pnpm test" }, end: "failed" }),
      turn("entry_5", "run_2", {
        sent_by: { chat: "chat_parent", model: { provider: "anthropic", id: "claude-opus" } },
      }),
    ],
    runs: [run("run_1", "completed"), run("run_2", "completed")],
    work: new Map(),
    live: undefined,
  });

  expect(views.map((view) => view.source)).toEqual([
    { kind: "owner" },
    { kind: "report", from: "chat_child", end: "failed" },
    { kind: "answer", question: "Which branch?" },
    { kind: "job", command: "pnpm test", end: "failed" },
    { kind: "agent", model: { provider: "anthropic", id: "claude-opus" } },
  ]);
});

test("a steer that landed mid-run joins its turn under its own span, and a report under the span before it", () => {
  const views = transcriptTurns({
    turns: [
      turn("entry_1", "run_1"),
      turn("entry_steer", "run_1"),
      turn("entry_report", "run_1", { from: "chat_child", end: "completed" }),
      turn("entry_woke", "run_2", { from: "chat_child", end: "failed" }),
      turn("entry_2", "run_3"),
    ],
    runs: [run("run_1", "completed"), run("run_2", "completed"), run("run_3", "running")],
    work: new Map(),
    live: undefined,
  });

  expect(views.map((view) => view.joins)).toEqual([false, true, true, false, false]);
  expect(views.map((view) => view.working)).toEqual([false, false, false, false, true]);
  expect(
    promptSpans(views).map((span) => [span.joins, ...span.turns.map((view) => view.turn.id)]),
  ).toEqual([
    [false, "entry_1"],
    [true, "entry_steer", "entry_report"],
    [false, "entry_woke"],
    [false, "entry_2"],
  ]);
});

function rows(view: ReturnType<typeof transcriptTurns>[number] | undefined): readonly string[] {
  return [...(view?.groups ?? []), ...(view?.reply === undefined ? [] : [view.reply])].map(
    turnGroupKey,
  );
}

test("a thought, a narration and the reply keep their rows from the first streamed word to the saved step", () => {
  const shown = (
    saved: readonly ChatsStep[],
    live: readonly { id: string; kind: "text" | "thinking"; text: string }[],
    extra: Partial<ChatsTurn> = {},
    status: ChatsRunView["status"] = "running",
  ): readonly string[] =>
    rows(
      transcriptTurns({
        turns: [turn("entry_1", "run_1", extra)],
        runs: [run("run_1", status)],
        work: new Map([["entry_1", steps(...saved)]]),
        live: { run: "run_1", items: [...live] },
      })[0],
    );
  const said = (entry: string, part: number, kind: "text" | "thinking"): ChatsStep => ({
    key: `${entry}:${String(part)}`,
    entry,
    created_at: AT,
    kind,
    text: kind,
  });
  const called: ChatsStep = {
    key: "call:b",
    entry: "entry_2",
    created_at: AT,
    kind: "tool",
    name: "read",
    result: "entry_3",
    outcome: "ok",
  };
  const first = [said("entry_2", 0, "thinking"), said("entry_2", 1, "text"), called];
  const answer = { id: "entry_4", created_at: AT, text: "All done." };

  const streaming = shown(
    [],
    [
      { id: "thinking_x", kind: "thinking", text: "Hm" },
      { id: "text_y", kind: "text", text: "Let me look." },
    ],
  );
  expect(streaming).toEqual(["step:entry_1+thinking:0", "response:entry_1+text:0"]);
  expect(shown(first, [])).toEqual([...streaming, "step:call:b"]);

  const replying = shown(first, [{ id: "text_z", kind: "text", text: "All" }]);
  expect(replying).toEqual([...streaming, "step:call:b", "response:call:b+text:0"]);
  expect(shown(first, [{ id: "text_z", kind: "text", text: "All" }], { answer })).toEqual(replying);
  expect(shown([...first, said("entry_4", 0, "text")], [], { answer }, "completed")).toEqual(
    replying,
  );
});

test("work that follows a saved reply in a run that goes on is shown after it, and the reply stays whole", () => {
  const saved = { ...reply, clipped: 40 };
  const answer = { id: "entry_r", created_at: AT, text: "Here is what I found, in full." };
  const [shown] = transcriptTurns({
    turns: [turn("entry_1", "run_1", { answer })],
    runs: [run("run_1", "running")],
    work: new Map([["entry_1", steps(saved)]]),
    live: { run: "run_1", items: [{ id: "t", kind: "thinking", text: "What else?" }] },
  });

  expect(shown?.reply).toBeUndefined();
  expect(
    shown?.parts.map((part) => [part.kind, "markdown" in part ? part.markdown : undefined]),
  ).toEqual([
    ["text", answer.text],
    ["thinking", "What else?"],
  ]);
  expect(shown?.replies.map(({ id }) => id)).toEqual(["text:1"]);
});

test("Worked for counts a run that was tried again from the retry", () => {
  const sent = Date.UTC(2026, 0, 1, 18);
  const retried = sent + 14 * 3_600_000;
  const at = (ms: number): string => new Date(ms).toISOString();
  const tool: ChatsStep = {
    key: "call:a",
    entry: "entry_t",
    created_at: at(sent + 1000),
    ended_at: at(sent + 4000),
    kind: "tool",
    name: "read",
    result: "entry_r",
    outcome: "ok",
  };
  const views = transcriptTurns({
    turns: [
      turn("entry_1", "run_1", {
        created_at: at(sent),
        work: { steps: 2, calls: 1 },
        answer: { id: "entry_a", created_at: at(retried + 9000), text: "Done." },
      }),
    ],
    runs: [{ ...run("run_1", "completed"), created_at: at(retried) }],
    work: new Map([["entry_1", steps(tool)]]),
    live: undefined,
  });

  expect(views.map((view) => view.workedMs)).toEqual([9000]);
});

test("Worked for runs from the message that opened the run to where its last reply began", () => {
  const at = (seconds: number): string =>
    new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();
  const tool: ChatsStep = {
    key: "call:a",
    entry: "entry_t",
    created_at: at(1),
    ended_at: at(40),
    kind: "tool",
    name: "read",
    result: "entry_r",
    outcome: "ok",
  };
  const views = transcriptTurns({
    turns: [
      turn("entry_1", "run_1", { created_at: at(0), work: { steps: 1, calls: 1 } }),
      turn("entry_steer", "run_1", {
        created_at: at(41),
        work: { steps: 1 },
        answer: { id: "entry_a", created_at: at(70), text: "Done." },
      }),
      turn("entry_2", "run_2", {
        created_at: at(100),
        work: { steps: 1 },
        answer: { id: "entry_b", created_at: at(103), text: "Hello." },
      }),
    ],
    runs: [run("run_1", "completed"), run("run_2", "completed")],
    work: new Map([
      ["entry_1", steps(tool)],
      [
        "entry_steer",
        steps({
          key: "entry_a:0",
          entry: "entry_a",
          created_at: at(70),
          started_at: at(61),
          ended_at: at(70),
          kind: "text",
          text: "Done.",
        }),
      ],
      ["entry_2", steps()],
    ]),
    live: undefined,
  });

  expect(views.map((view) => view.workedMs)).toEqual([undefined, 61_000, undefined]);
});

test("steps still loading leave the turn unloaded and empty; the last turn of each run is marked", () => {
  const views = transcriptTurns({
    turns: [turn("entry_1", "run_1"), turn("entry_2", "run_1"), turn("entry_3", "run_2")],
    runs: [run("run_1", "failed"), run("run_2", "completed")],
    work: new Map<string, TurnSteps>([
      ["entry_1", { status: "loading" }],
      ["entry_2", { status: "error" }],
    ]),
    live: undefined,
  });

  expect(views.map((view) => view.loaded)).toEqual([false, true, false]);
  expect(views.map((view) => view.lastOfRun)).toEqual([false, true, true]);
  expect(views[0]?.parts).toEqual([]);
});

test("the visit boundary waits for the transcript, then starts at the read mark", () => {
  const replies = [{ id: "r1", at: 5, row: "a" }];

  expect(
    visitBoundary({ visit: undefined, readThrough: "3", settled: false, looking: true, replies }),
  ).toBeUndefined();
  expect(
    visitBoundary({ visit: undefined, readThrough: "3", settled: true, looking: true, replies }),
  ).toBe(3);
  expect(
    visitBoundary({ visit: undefined, readThrough: "0", settled: true, looking: true, replies }),
  ).toBeNull();
});

test("each turn's view is the one a fresh derivation gives, as runs stream, steer, end, branch and load earlier turns", () => {
  const derive = (input: Parameters<typeof transcriptTurns>[0]) => {
    const views = transcriptTurns(input);

    expect(views).toEqual(transcriptTurns(structuredClone(input)));

    return views;
  };
  const shape = (views: readonly TurnView[]) =>
    views.map((view) => [view.turn.id, view.latest, view.lastOfRun, view.joins]);
  const first = turn("entry_1", "run_1");
  const second = turn("entry_2", "run_2");
  const steer = turn("entry_3", "run_2");
  const before = [turn("entry_0", "run_0"), turn("entry_4", "run_1")];
  const runs = [run("run_1", "completed"), run("run_2", "running")];
  const ended = [runs[0] ?? run("run_1", "completed"), run("run_2", "completed")];
  const work = new Map(
    Object.entries({
      entry_0: steps(thought),
      entry_1: steps(reply),
      entry_2: steps(thought),
      entry_3: steps(),
      entry_4: steps(),
    }),
  );
  const live = (text: string, on = "run_2") => ({
    run: on,
    items: [{ id: "live_1", kind: "text" as const, text }],
  });

  const opened = derive({ turns: [first, second], runs, work, live: live("Hel") });
  const streamed = derive({ turns: [first, second], runs, work, live: live("Hello") });

  expect(streamed[0]).toBe(opened[0]);
  expect(streamed[1]).not.toBe(opened[1]);

  const steered = derive({ turns: [first, second, steer], runs, work, live: live("On it") });

  expect(steered[0]).toBe(opened[0]);
  expect(shape(steered)).toEqual([
    ["entry_1", false, true, false],
    ["entry_2", false, false, false],
    ["entry_3", true, true, true],
  ]);

  const stopped = derive({ turns: [first, second, steer], runs: ended, work, live: undefined });

  expect(stopped[0]).toBe(opened[0]);
  expect(derive({ turns: [first, second, steer], runs: [...ended], work, live: undefined })).toBe(
    stopped,
  );

  const answer = { id: "entry_a", created_at: AT, sequence: "9", text: "Done." };
  const answered = { ...steer, answer };
  const replied = derive({ turns: [first, second, answered], runs: ended, work, live: undefined });

  expect(replied[2]?.reply).toBeDefined();

  const paged = new Map([...work, ["entry_1", steps(thought, reply)]]);
  const read = derive({
    turns: [first, second, answered],
    runs: ended,
    work: paged,
    live: undefined,
  });

  expect(read[0]?.parts.map((part) => part.id)).toEqual(["think:1", "text:1"]);
  expect(read[1]).toBe(stopped[1]);

  const older = [run("run_0", "completed"), ...ended];
  const loaded = derive({
    turns: [...before, first, second, answered],
    runs: older,
    work: paged,
    live: undefined,
  });

  expect(loaded[2]?.joins).toBe(true);
  expect(loaded[3]).toBe(read[1]);

  const next = turn("entry_5", "run_3");
  const started = derive({
    turns: [...before, first, second, answered, next],
    runs: [...older, run("run_3", "running")],
    work: paged,
    live: live("Next", "run_3"),
  });

  expect(shape(started).slice(4)).toEqual([
    ["entry_3", false, true, true],
    ["entry_5", true, true, false],
  ]);

  const branched = derive({
    turns: [...before, first, turn("entry_6", "run_1")],
    runs: older,
    work: paged,
    live: undefined,
  });

  expect(shape(branched).slice(2)).toEqual([
    ["entry_1", false, false, true],
    ["entry_6", true, true, true],
  ]);
});
