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
import type { Msg } from "../../src/model/msg.ts";
import { deriveScreen } from "../../src/model/screen.ts";
import {
  answered,
  AT,
  change,
  CHAT,
  chatEvent,
  entryId,
  fresh,
  play,
  RUN,
  run,
  step,
  turn,
} from "./fixture.ts";

const OTHER_RUN = "run_00000000-0000-7000-8000-000000000002";

function opened(turns: readonly ChatsTurn[], shownRun: ChatsRunView = run("running")): ChatView {
  return applyChatEvent(null, change({ head: 1, turns: [...turns], runs: [shownRun] }));
}

function shown(view: ChatView) {
  return deriveTranscript({
    view,
    asking: false,
    unsent: [],
    expanded: false,
    whole: new Map(),
    cwd: "/work",
    editing: null,
  });
}

const kinds = (model: TurnModel | undefined) => model?.blocks.map((block) => block.kind);

test("a continuing snapshot updates turns, runs and inbox while keeping work and generation", () => {
  const first = opened([turn(1, "fix it", { clipped: 9000 })]);
  const withWork: ChatView = {
    ...first,
    work: new Map([[entryId(1), { steps: [], earlier: null, live: null }]]),
  };

  const second = applyChatEvent(
    withWork,
    change({
      head: 3,
      turns: [
        turn(1, "fix it", {
          clipped: 9000,
          work: { steps: 2, calls: 1 },
          answer: { id: entryId(3), created_at: AT, text: "done" },
        }),
      ],
      runs: [run("completed")],
      inbox: [{ id: entryId(9), delivery: "queue", text: "later" }],
      waiting: 4,
    }),
  );

  expect(second.turns).toEqual([
    {
      id: entryId(1),
      created_at: AT,
      sequence: "1",
      run: RUN,
      text: "fix it",
      clipped: 9000,
      work: { steps: 2, calls: 1 },
      answer: { id: entryId(3), created_at: AT, text: "done" },
    },
  ]);
  expect(second.runs.get(RUN)?.status).toBe("completed");
  expect(second.waiting).toBe(4);
  expect(second.head).toBe(entryId(3));
  expect(second.work).toBe(withWork.work);
  expect(second.generation).toBe(first.generation);
  expect(liveRun(first)?.id).toBe(RUN);
  expect(liveRun(second)).toBeNull();
});

test("a new turn on the same branch keeps work and generation", () => {
  const first = opened([turn(1, "one")]);
  const withWork: ChatView = {
    ...first,
    work: new Map([[entryId(1), { steps: [], earlier: null, live: null }]]),
  };
  const view = applyChatEvent(
    withWork,
    change({ head: 2, turns: [turn(1, "one"), turn(2, "two")], runs: [run("running")] }),
  );

  expect(view.turns.map((held) => held.text)).toEqual(["one", "two"]);
  expect(view.work).toBe(withWork.work);
  expect(view.generation).toBe(first.generation);
});

test("a snapshot that starts elsewhere replaces what was held; one that starts at the same turn keeps the work", () => {
  const old = opened([turn(1, "old"), turn(2, "then")]);
  const withWork: ChatView = {
    ...old,
    work: new Map([[entryId(1), { steps: [], earlier: null, live: null }]]),
  };

  const diverged = applyChatEvent(
    withWork,
    change({ head: 3, turns: [turn(3, "new")], earlier: entryId(3) }),
  );

  expect(diverged.turns.map((held) => held.id)).toEqual([entryId(3)]);
  expect(diverged.runs.size).toBe(0);
  expect(diverged.work.size).toBe(0);
  expect(diverged.earlier).toBe(entryId(3));
  expect(diverged.generation).toBe(old.generation + 1);

  const rewound = applyChatEvent(withWork, change({ head: 1, turns: [turn(1, "old")] }));

  expect(rewound.turns.map((held) => held.id)).toEqual([entryId(1)]);
  expect(rewound.work).toBe(withWork.work);
  expect(rewound.generation).toBe(old.generation);

  const edited = applyChatEvent(
    withWork,
    change({ head: 4, turns: [turn(1, "old"), turn(4, "rewritten")] }),
  );

  expect(edited.turns.map((held) => held.id)).toEqual([entryId(1), entryId(4)]);
  expect(edited.generation).toBe(old.generation);
});

test("pages read before a snapshot stay joined while it starts at the same turn, and go when it moves", () => {
  const window = change({ head: 6, turns: [turn(5, "five"), turn(6, "six")], earlier: entryId(5) });
  const paged = applyTurnsPage(applyChatEvent(null, window), {
    turns: [turn(3, "three"), turn(4, "four")],
    runs: [],
    earlier: entryId(3),
  });

  const grown = applyChatEvent(
    paged,
    change({
      head: 7,
      turns: [turn(5, "five"), turn(6, "six"), turn(7, "seven")],
      earlier: entryId(5),
    }),
  );

  expect(grown.turns.map((held) => held.text)).toEqual(["three", "four", "five", "six", "seven"]);
  expect(grown.earlier).toBe(entryId(3));
  expect(grown.generation).toBe(paged.generation);

  const moved = applyChatEvent(
    grown,
    change({ head: 8, turns: [turn(7, "seven"), turn(8, "eight")], earlier: entryId(7) }),
  );

  expect(moved.turns.map((held) => held.text)).toEqual(["seven", "eight"]);
  expect(moved.earlier).toBe(entryId(7));
  expect(moved.generation).toBe(paged.generation + 1);
});

test("a retry is a working status and stays out of the reply", () => {
  const go = turn(1, "go");
  const view = applyChatEvent(
    opened([go]),
    change({
      head: 1,
      turns: [go],
      runs: [run("running")],
      live: { run: RUN, items: [{ id: "retry_1", kind: "retry", text: "rate limit" }] },
    }),
  );
  const shownTurn = shown(view).turns[0];

  expect(shownTurn?.status).toMatchObject({ kind: "working", activity: "Retrying" });
  expect(shownTurn?.blocks.map((block) => block.kind)).toEqual(["user"]);
});

test("live replaces the held live items whole, and its absence clears live without dropping work", () => {
  const go = turn(1, "go");
  let view = opened([go]);
  view = { ...view, work: new Map([[entryId(1), { steps: [], earlier: null, live: null }]]) };

  view = applyChatEvent(
    view,
    change({
      head: 1,
      turns: [go],
      runs: [run("running")],
      live: {
        run: RUN,
        items: [
          { id: "x", kind: "text", offset: 0, text: "Hello" },
          { id: "x", kind: "tool", offset: 0, text: "" },
        ],
      },
    }),
  );

  expect(view.live?.items).toEqual([
    { id: "x", kind: "text", text: "Hello" },
    { id: "x", kind: "tool", text: "" },
  ]);
  expect(shown(view).turns[0]?.blocks.at(-1)).toEqual({
    kind: "text",
    key: `${entryId(1)}:live:x`,
    text: "Hello",
    live: true,
    cut: false,
  });

  view = applyChatEvent(
    view,
    change({
      head: 1,
      turns: [go],
      runs: [run("running")],
      live: { run: RUN, items: [{ id: "x", kind: "tool", offset: 0, text: "" }] },
    }),
  );

  expect(view.live?.items).toEqual([{ id: "x", kind: "tool", text: "" }]);

  const cleared = applyChatEvent(view, change({ head: 1, turns: [go], runs: [run("running")] }));

  expect(cleared.live).toBeNull();
  expect(cleared.work).toBe(view.work);
  expect(cleared.generation).toBe(view.generation);
});

test("a turn shows its message and its answer, then how the run ended", () => {
  const view = applyChatEvent(
    null,
    change({
      head: 9,
      turns: [
        answered(1, "fix it", { entry: 9, text: "done" }, { work: { steps: 12, calls: 25 } }),
      ],
      runs: [
        run("completed", {
          ended_at: "2026-12-05T00:01:14Z",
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
    durationMs: 74_000,
    failure: null,
    stopped: false,
  });
  expect(
    shown(opened([turn(1, "go")], run("completed", { ended_at: "2026-12-05T00:00:59Z" }))).turns[0]
      ?.status,
  ).toBeNull();
});

test("a compaction's own turn shows its note without an empty message above it", () => {
  const compaction: ChatsTurn = {
    id: entryId(5),
    created_at: AT,
    sequence: "5",
    run: OTHER_RUN,
    work: { compacted: true },
  };
  const turns = opened(
    [answered(1, "fix it", { entry: 3, text: "done" }), compaction],
    run("completed"),
  );
  const summary = step(entryId(5), 5, { kind: "compaction", text: "what came before" });
  const view: ChatView = {
    ...turns,
    work: new Map([[entryId(5), applyWorkEvent({ steps: [summary] })]]),
  };

  expect(shown(view).turns.map(kinds)).toEqual([["user", "text"], ["note"]]);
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
  const building = turn(1, "build it", { work: { steps: 1, calls: 1, last: "$ make" } });
  let view = opened([building]);

  expect(shown(view).turns[0]?.status).toMatchObject({ kind: "working", activity: null });

  view = applyChatEvent(
    view,
    change({
      head: 1,
      turns: [building],
      runs: [run("running")],
      live: {
        run: RUN,
        items: [{ id: "t", kind: "thinking", offset: 0, text: "hm" }],
      },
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
    change({
      head: 1,
      turns: [building],
      runs: [run("running")],
      live: {
        run: RUN,
        items: [
          { id: "t", kind: "thinking", offset: 0, text: "hm" },
          { id: "call_1", kind: "tool", offset: 0, text: "" },
        ],
      },
    }),
  );

  expect(shown(view).turns[0]?.status).toMatchObject({ kind: "working" });
});

test("a turn's work shows every step once, the answer last, and a running tool's output so far", () => {
  const base = opened([
    answered(1, "fix it", { entry: 4, text: "done" }, { work: { steps: 2, calls: 2 } }),
  ]);
  const work = applyWorkEvent({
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

test("each work event is a whole snapshot of steps, earlier and live", () => {
  const first = applyWorkEvent({
    steps: [step("call:a", 2, { kind: "tool", name: "shell" })],
    earlier: "older",
  });
  const landed = applyWorkEvent({
    steps: [
      step("call:a", 2, { kind: "tool", name: "shell", result: entryId(3), outcome: "ok" }),
      step(`${entryId(4)}:0`, 4, { text: "done" }),
    ],
  });

  expect(first.earlier).toBe("older");
  expect(landed.earlier).toBeNull();
  expect(landed.steps.map((held) => [held.key, held.outcome])).toEqual([
    ["call:a", "ok"],
    [`${entryId(4)}:0`, undefined],
  ]);
  expect(applyWorkEvent({ steps: [] }).steps).toEqual([]);
});

test("a page of older turns goes before the ones held and survives later windowed snapshots", () => {
  const view = applyChatEvent(
    null,
    change({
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

  const after = applyChatEvent(
    paged,
    change({
      head: 7,
      turns: [turn(5, "new"), turn(7, "newest")],
      runs: [run("completed")],
      earlier: entryId(5),
    }),
  );

  expect(after.turns.map((held) => held.text)).toEqual(["old", "older too", "new", "newest"]);
  expect(after.runs.get(RUN)?.status).toBe("completed");
  expect(after.runs.get(OTHER_RUN)?.status).toBe("completed");
  expect(after.earlier).toBeNull();
  expect(after.generation).toBe(paged.generation);
});

test("a mid-stream reconnect on turns.watch and work.watch yields the same view and transcript as following live", () => {
  const turn1 = answered(1, "fix it", { entry: 2, text: "checked" });
  const turn2 = turn(3, "ship it", { work: { steps: 1, calls: 1, last: "$ make" } });
  const event1 = change({
    head: 1,
    turns: [turn(1, "fix it")],
    runs: [run("running")],
    live: { run: RUN, items: [{ id: "r1", kind: "text", offset: 0, text: "Checking" }] },
  });
  const event2 = change({
    head: 3,
    turns: [turn1, turn(3, "ship it")],
    runs: [run("running")],
    inbox: [{ id: entryId(9), delivery: "queue", text: "and tag it" }],
    waiting: 1,
    waiting_ids: [entryId(9)],
    live: {
      run: RUN,
      items: [
        { id: "th", kind: "thinking", offset: 0, text: "planning" },
        { id: "r2", kind: "text", offset: 0, text: "Shipping" },
      ],
    },
  });
  const latestChat = change({
    chat: { id: CHAT, title: "Ship the fix", folder: "/work", held: false },
    head: 4,
    turns: [turn1, turn2],
    runs: [run("running")],
    inbox: [
      { id: entryId(9), delivery: "queue", text: "and tag it" },
      { id: entryId(10), delivery: "queue", text: "and announce" },
    ],
    waiting: 2,
    waiting_ids: [entryId(9), entryId(10)],
    live: {
      run: RUN,
      items: [
        { id: "r2", kind: "text", offset: 0, text: "Almost done" },
        { id: "c2", kind: "tool", offset: 0, text: "" },
      ],
    },
  });
  const work1 = {
    head: entryId(4),
    steps: [
      step(`${entryId(4)}:0`, 4, { kind: "thinking", text: "planning" }),
      step("call:c2", 4, { kind: "tool", name: "shell", label: "$ make" }),
    ],
    live: {
      run: RUN,
      items: [{ id: "c2", kind: "tool" as const, offset: 0, text: "step 1\n" }],
    },
  };
  const latestWork = {
    head: entryId(4),
    steps: [
      step(`${entryId(4)}:0`, 4, { kind: "thinking", text: "planning" }),
      step("call:c2", 4, { kind: "tool", name: "shell", label: "$ make" }),
    ],
    live: {
      run: RUN,
      items: [{ id: "c2", kind: "tool" as const, offset: 0, text: "step 1\nstep 2\n" }],
    },
  };

  let live = applyChatEvent(null, event1);
  live = applyChatEvent(live, event2);
  live = { ...live, work: new Map([[entryId(3), applyWorkEvent(work1)]]) };
  live = applyChatEvent(live, latestChat);
  live = { ...live, work: new Map([[entryId(3), applyWorkEvent(latestWork)]]) };

  const reconnectedFresh: ChatView = {
    ...applyChatEvent(null, latestChat),
    work: new Map([[entryId(3), applyWorkEvent(latestWork)]]),
  };
  const stale = applyChatEvent(null, event1);
  const reconnectedStale: ChatView = {
    ...applyChatEvent(stale, latestChat),
    work: new Map([[entryId(3), applyWorkEvent(latestWork)]]),
  };

  expect(reconnectedFresh).toEqual(live);
  expect(reconnectedStale).toEqual(live);
  expect(shown(reconnectedFresh)).toEqual(shown(live));
  expect(shown(reconnectedStale)).toEqual(shown(live));
});

test("reconnecting mid-stream through reduce with the latest turns and work snapshots produces the same screen as following live", () => {
  const event1 = change({
    head: 1,
    runs: [run("running")],
    turns: [turn(1, "check it")],
    live: { run: RUN, items: [{ id: "r1", kind: "text", offset: 0, text: "Checking" }] },
  });
  const latestChat = change({
    head: 4,
    runs: [run("running")],
    turns: [
      answered(1, "check it", { entry: 2, text: "checked" }),
      turn(3, "build it", { work: { steps: 1, calls: 1, last: "$ make" } }),
    ],
    live: {
      run: RUN,
      items: [
        { id: "r2", kind: "text", offset: 0, text: "Building" },
        { id: "c2", kind: "tool", offset: 0, text: "" },
      ],
    },
  });
  const w1 = {
    head: entryId(2),
    steps: [step(`${entryId(2)}:0`, 2, { kind: "text", text: "checked" })],
  };
  const w2 = {
    head: entryId(4),
    steps: [step("call:c2", 4, { kind: "tool", name: "shell", label: "$ make" })],
    live: {
      run: RUN,
      items: [{ id: "c2", kind: "tool" as const, offset: 0, text: "compiling..." }],
    },
  };
  const workMsg = (generation: number, id: number, event: typeof w1 | typeof w2): Msg => ({
    kind: "work-event",
    chat: CHAT,
    generation,
    turn: entryId(id),
    event,
  });

  const liveFirst = play(fresh({ created: true }), chatEvent(event1));
  const liveGen = liveFirst.state.chat.view?.generation ?? 0;
  const live = play(
    liveFirst.state,
    workMsg(liveGen, 1, w1),
    chatEvent(latestChat),
    workMsg(liveGen, 3, w2),
  ).state;

  const freshStart = play(fresh({ created: true }), chatEvent(latestChat));
  const freshGen = freshStart.state.chat.view?.generation ?? 0;
  const reconnectedFresh = play(
    freshStart.state,
    workMsg(freshGen, 1, w1),
    workMsg(freshGen, 3, w2),
  ).state;
  const reconnectedStale = play(
    liveFirst.state,
    chatEvent(latestChat),
    workMsg(liveGen, 1, w1),
    workMsg(liveGen, 3, w2),
  ).state;

  expect(freshStart.effects).toEqual(
    expect.arrayContaining([
      { kind: "load-work", chat: CHAT, turn: entryId(1), generation: freshGen },
      { kind: "watch-work", chat: CHAT, turn: entryId(3), generation: freshGen },
    ]),
  );
  expect(deriveScreen(reconnectedFresh)).toEqual(deriveScreen(live));
  expect(deriveScreen(reconnectedStale)).toEqual(deriveScreen(live));
});

test("a question with no options, or an empty list of them, wants free text", () => {
  const question = { id: "question_1", app: "agent", state: "blocked" as const, msg: "Name?" };

  expect(choices(question)).toBeNull();
  expect(choices({ ...question, actions: [] })).toBeNull();
  expect(choices({ ...question, actions: [{ id: "a", label: "A" }] })).toEqual([
    { id: "a", label: "A" },
  ]);
});
