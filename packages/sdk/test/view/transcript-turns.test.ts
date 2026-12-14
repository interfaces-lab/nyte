import type { ChatsRunView, ChatsStep, ChatsTurn } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import { promptSpans, transcriptTurns, waitingLabel } from "../../src/view/transcript-turns.ts";
import type { TurnSteps } from "../../src/view/transcript-turns.ts";
import { visitBoundary } from "../../src/view/transcript-unread.ts";

const AT = "2026-12-11T16:58:01.000Z";

function turn(id: string, run: string, extra: Partial<ChatsTurn> = {}): ChatsTurn {
  return { id, run, created_at: AT, sequence: "1", text: id, work: {}, ...extra };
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
  expect(first?.live.state).toBe("idle");
  expect(first?.messages.map((message) => message.id)).toEqual(["think:1"]);
  expect(second?.working).toBe(true);
  expect(second?.parts).toMatchObject([{ kind: "response" }]);
  expect(second?.live).toMatchObject({ state: "planning", planning: false });
});

test("a working turn whose last part is a step group leads its live row with the group", () => {
  const [only] = transcriptTurns({
    turns: [turn("entry_1", "run_1")],
    runs: [run("run_1", "running")],
    work: new Map([["entry_1", steps(thought)]]),
    live: undefined,
  });

  expect(only?.live).toMatchObject({ state: "grouped", planning: true, newest: "think:1" });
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
    { id: "text:1", at: 7, row: "response:text:1" },
    { id: "entry_a", at: 9, row: "answer:entry_a" },
  ]);
});

test("only the owner's own message is a prompt: a report and a late answer say what they are", () => {
  const views = transcriptTurns({
    turns: [
      turn("entry_1", "run_1"),
      turn("entry_2", "run_1", { from: "chat_child", end: "failed" }),
      turn("entry_3", "run_2", { answers: { question: "Which branch?" } }),
    ],
    runs: [run("run_1", "completed"), run("run_2", "completed")],
    work: new Map(),
    live: undefined,
  });

  expect(views.map((view) => view.source)).toEqual([
    { kind: "owner" },
    { kind: "report", from: "chat_child", end: "failed" },
    { kind: "answer", question: "Which branch?" },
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
