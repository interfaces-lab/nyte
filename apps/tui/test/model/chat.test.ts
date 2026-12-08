import { expect, test } from "bun:test";
import {
  applyChatEvent,
  applyTurnsPage,
  applyWorkEvent,
  choices,
  liveRun,
} from "../../src/model/chat.ts";
import type { ChatView } from "../../src/model/chat.ts";
import { deriveTranscript } from "../../src/model/transcript.ts";
import type { TurnModel } from "../../src/model/transcript.ts";
import type { ChatsRunView, ChatsTurn } from "@nyte-ai/sdk/server";
import { answered, change, entryId, progress, RUN, run, step, turn } from "./fixture.ts";

const OTHER_RUN = "run_00000000-0000-7000-8000-000000000002";

function liveText(offset: number, text: string, fresh = false) {
  return progress({ run: RUN, items: [{ id: "a", kind: "text", offset, text, fresh }] });
}

function opened(turns: readonly ChatsTurn[], shownRun: ChatsRunView = run("running")): ChatView {
  return applyChatEvent(
    null,
    change({ snapshot: true, head: 1, turns: [...turns], runs: [shownRun] }),
  );
}

function shown(view: ChatView) {
  return deriveTranscript({
    view,
    unsent: [],
    inputs: new Map(),
    expanded: false,
    whole: new Map(),
    cwd: "/work",
  });
}

const kinds = (model: TurnModel | undefined) => model?.blocks.map((block) => block.kind);

test("a turn sent again keeps the text, origin and length held, and takes everything else", () => {
  const first = opened([turn(1, "fix it", { clipped: 9000 })]);

  const second = applyChatEvent(
    first,
    change({
      head: 3,
      turns: [
        {
          id: entryId(1),
          run: RUN,
          work: { steps: 2, calls: 1 },
          answer: { id: entryId(3), text: "done" },
        },
      ],
      runs: [run("completed")],
      inbox: [{ id: entryId(9), delivery: "queue", text: "later" }],
      waiting: 4,
    }),
  );

  expect(second.turns).toEqual([
    {
      id: entryId(1),
      run: RUN,
      text: "fix it",
      clipped: 9000,
      work: { steps: 2, calls: 1 },
      answer: { id: entryId(3), text: "done" },
    },
  ]);
  expect(second.runs.get(RUN)?.status).toBe("completed");
  expect(second.waiting).toBe(4);
  expect(second.head).toBe(entryId(3));
  expect(second.generation).toBe(first.generation);
  expect(liveRun(first)?.id).toBe(RUN);
  expect(liveRun(second)).toBeNull();
});

test("a new turn is added after the ones held", () => {
  const view = applyChatEvent(
    opened([turn(1, "one")]),
    change({ head: 2, turns: [turn(2, "two")] }),
  );

  expect(view.turns.map((held) => held.text)).toEqual(["one", "two"]);
});

test("a snapshot replaces what was held, drops the work read, and starts a new generation", () => {
  const old = opened([turn(1, "old")]);
  const withWork: ChatView = {
    ...old,
    work: new Map([[entryId(1), { steps: [], earlier: null, live: null }]]),
  };

  const next = applyChatEvent(
    withWork,
    change({ snapshot: true, head: 3, turns: [turn(3, "new")], earlier: entryId(3) }),
  );

  expect(next.turns.map((held) => held.id)).toEqual([entryId(3)]);
  expect(next.runs.size).toBe(0);
  expect(next.work.size).toBe(0);
  expect(next.earlier).toBe(entryId(3));
  expect(next.generation).toBe(old.generation + 1);
});

test("an event progress caused keeps the chat, head, inbox and questions, and live left out means none", () => {
  const held = applyChatEvent(
    null,
    change({
      snapshot: true,
      head: 1,
      turns: [turn(1, "go")],
      questions: [{ id: "question_1", run: RUN, text: "Which?" }],
      live: { run: RUN, whole: true, items: [{ id: "r", kind: "text", offset: 0, text: "Hi" }] },
    }),
  );
  const next = applyChatEvent(held, progress());

  expect(next.questions).toEqual(held.questions);
  expect(next.head).toBe(held.head);
  expect(next.live).toBeNull();
});

test("live text is appended after its offset and replaced when it comes fresh", () => {
  let view = opened([turn(1, "go")]);

  view = applyChatEvent(view, liveText(0, "Hel", true));
  view = applyChatEvent(view, liveText(3, "lo"));

  expect(view.live?.items).toEqual([{ id: "a", kind: "text", text: "Hello" }]);

  view = applyChatEvent(view, liveText(100, "the end of a longer reply", true));

  expect(view.live?.items[0]?.text).toBe("the end of a longer reply");

  view = applyChatEvent(view, liveText(0, "Again", true));

  expect(view.live?.items[0]?.text).toBe("Again");
  expect(shown(view).turns[0]?.blocks.at(-1)).toEqual({
    kind: "text",
    key: `${entryId(1)}:live:a`,
    text: "Again",
    live: true,
    cut: false,
  });
});

test("live that isn't whole lists only what grew; whole live drops the rest", () => {
  let view = opened([turn(1, "go")]);

  view = applyChatEvent(
    view,
    progress({
      run: RUN,
      whole: true,
      items: [
        { id: "x", kind: "text", offset: 0, text: "reply" },
        { id: "x", kind: "tool", offset: 0, text: "" },
      ],
    }),
  );
  view = applyChatEvent(
    view,
    progress({ run: RUN, items: [{ id: "x", kind: "text", offset: 5, text: "!" }] }),
  );

  expect(view.live?.items).toEqual([
    { id: "x", kind: "text", text: "reply!" },
    { id: "x", kind: "tool", text: "" },
  ]);

  view = applyChatEvent(
    view,
    progress({ run: RUN, whole: true, items: [{ id: "x", kind: "tool", offset: 0, text: "" }] }),
  );

  expect(view.live?.items).toEqual([{ id: "x", kind: "tool", text: "" }]);
});

test("a turn shows its message and its answer, then how the run ended", () => {
  const view = applyChatEvent(
    null,
    change({
      snapshot: true,
      head: 9,
      turns: [
        answered(1, "fix it", { entry: 9, text: "done" }, { work: { steps: 12, calls: 25 } }),
      ],
      runs: [
        run("completed", {
          ended_at: "2026-12-05T00:00:04.500Z",
          changes: {
            files: [{ path: "/work/a.txt", added: 1, removed: 1 }],
            more: 4,
            added: 9,
            removed: 3,
            before: "b",
            after: "a",
          },
        }),
      ],
    }),
  );
  const [only] = shown(view).turns;

  expect(kinds(only)).toEqual(["user", "text"]);
  expect(only?.blocks[0]).toMatchObject({ text: "fix it", pending: false, cut: false });
  expect(only?.blocks[1]).toMatchObject({ text: "done", live: false });
  expect(only?.status).toEqual({
    kind: "settled",
    durationMs: 4500,
    failure: null,
    stopped: false,
  });
});

test("how a run ended shows after its last turn, and a partial run shows nothing", () => {
  const card = { changes: { files: [], added: 0, removed: 0 } };
  const steered = [turn(1, "go"), turn(3, "and steer")];
  const ended = shown(opened(steered, run("stopped", card))).turns;

  expect(ended.map(kinds)).toEqual([["user"], ["user"]]);
  expect(ended.map((one) => one.status?.kind ?? null)).toEqual([null, "settled"]);

  const partial = shown(opened(steered, run(undefined, { ...card, partial: true }))).turns;

  expect(partial.map(kinds)).toEqual([["user"], ["user"]]);
  expect(partial.map((one) => one.status)).toEqual([null, null]);
});

test("a failed run ends with its reason and a stopped one says so", () => {
  const go = [turn(1, "go")];

  expect(shown(opened(go, run("failed", { error: "no model" }))).turns[0]?.status).toMatchObject({
    failure: "no model",
    stopped: false,
  });
  expect(shown(opened(go, run("stopped"))).turns[0]?.status).toMatchObject({
    failure: "Run stopped.",
    stopped: true,
  });
});

test("a going turn says it is thinking while the latest live item is thinking, and working otherwise", () => {
  let view = opened([turn(1, "build it", { work: { steps: 1, calls: 1, last: "$ make" } })]);

  expect(shown(view).turns[0]?.status).toMatchObject({ kind: "working", activity: null });

  view = applyChatEvent(
    view,
    progress({
      run: RUN,
      whole: true,
      items: [{ id: "t", kind: "thinking", offset: 0, text: "hm" }],
    }),
  );

  expect(shown(view).turns[0]?.status).toMatchObject({ kind: "thinking" });
  expect(shown(view).turns[0]?.blocks.at(-1)).toMatchObject({
    kind: "thinking",
    text: "hm",
    live: true,
  });

  view = applyChatEvent(
    view,
    progress({ run: RUN, items: [{ id: "call_1", kind: "tool", offset: 0, text: "" }] }),
  );

  expect(shown(view).turns[0]?.status).toMatchObject({ kind: "working" });
});

test("a turn's work shows every step once, the answer last, and a running tool's output so far", () => {
  const base = opened([
    answered(1, "fix it", { entry: 4, text: "done" }, { work: { steps: 2, calls: 2 } }),
  ]);
  const work = applyWorkEvent(undefined, {
    snapshot: true,
    earlier: "older",
    steps: [
      step(`${entryId(2)}:0`, 2, { kind: "thinking", text: "hm" }),
      step("call:c1", 2, {
        kind: "tool",
        name: "shell",
        label: "$ ls",
        result: entryId(3),
        outcome: "error",
        text: "boom",
      }),
      step("call:c2", 2, { kind: "tool", name: "shell", label: "$ make" }),
      step(`${entryId(4)}:0`, 4, { kind: "text", text: "done" }),
    ],
    live: {
      run: RUN,
      whole: true,
      items: [{ id: "c2", kind: "tool", offset: 0, text: "compiling" }],
    },
  });
  const view: ChatView = { ...base, work: new Map([[entryId(1), work]]) };
  const [only] = shown(view).turns;
  const headings = only?.blocks.flatMap((block) =>
    block.kind === "tool" ? [block.card.heading.map((chunk) => chunk.text).join("")] : [],
  );

  expect(kinds(only)).toEqual(["user", "note", "thinking", "tool", "tool", "text"]);
  expect(headings).toEqual(["✗ ran ls  boom · failed", "● running make  compiling"]);
});

test("work events replace steps by key and add the others; a snapshot replaces them all", () => {
  const first = applyWorkEvent(undefined, {
    snapshot: true,
    steps: [step("call:a", 2, { kind: "tool", name: "shell" })],
  });
  const landed = applyWorkEvent(first, {
    steps: [
      step("call:a", 2, { kind: "tool", name: "shell", result: entryId(3), outcome: "ok" }),
      step(`${entryId(4)}:0`, 4, { text: "done" }),
    ],
  });

  expect(landed.steps.map((held) => [held.key, held.outcome])).toEqual([
    ["call:a", "ok"],
    [`${entryId(4)}:0`, undefined],
  ]);
  expect(applyWorkEvent(landed, { snapshot: true, steps: [] }).steps).toEqual([]);
});

test("a page of older turns goes before the ones held and leaves the runs the watch keeps", () => {
  const view = applyChatEvent(
    null,
    change({
      snapshot: true,
      head: 5,
      turns: [turn(5, "new")],
      runs: [run("running")],
      earlier: entryId(5),
    }),
  );
  const paged = applyTurnsPage(view, {
    turns: [turn(1, "old", { run: OTHER_RUN }), turn(3, "older too")],
    runs: [run("completed"), run("completed", { id: OTHER_RUN })],
  });

  expect(paged.turns.map((held) => held.text)).toEqual(["old", "older too", "new"]);
  expect(paged.runs.get(RUN)?.status).toBe("running");
  expect(paged.runs.get(OTHER_RUN)?.status).toBe("completed");
  expect(paged.earlier).toBeNull();
  expect(shown(view).earlier).toBe(true);
});

test("a question with no options, or an empty list of them, wants free text", () => {
  const question = { id: "question_1" as const, run: RUN, text: "Name?" };

  expect(choices(question)).toBeNull();
  expect(choices({ ...question, options: [] })).toBeNull();
  expect(choices({ ...question, options: [{ id: "a", label: "A" }] })).toEqual([
    { id: "a", label: "A" },
  ]);
});
