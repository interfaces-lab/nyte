import { expect, test } from "bun:test";
import {
  applyChatEvent,
  applyTurnsPage,
  applyWorkEvent,
  choices,
  liveRun,
  transcript,
} from "../../src/model/chat.ts";
import type { ChatView } from "../../src/model/chat.ts";
import type { ChatsRunView, ChatsTurn } from "@nyte-ai/sdk/server";
import { answered, change, entryId, progress, RUN, run, step, turn } from "./fixture.ts";

const OTHER_RUN = "run_00000000-0000-7000-8000-000000000002";

function liveText(offset: number, text: string, fresh = false) {
  return progress(2, { run: RUN, items: [{ id: "a", kind: "text", offset, text, fresh }] });
}

function snapshotRows(turns: readonly ChatsTurn[], shown: ChatsRunView) {
  return transcript(
    applyChatEvent(null, change(1, { snapshot: true, head: 1, turns: [...turns], runs: [shown] })),
    false,
  );
}

function opened(turns: readonly ChatsTurn[]): ChatView {
  return applyChatEvent(
    null,
    change(1, { snapshot: true, head: 1, turns: [...turns], runs: [run("running")] }),
  );
}

test("a turn sent again keeps the text, origin and length held, and takes everything else", () => {
  const first = opened([turn(1, "fix it", { clipped: 9000 })]);

  const second = applyChatEvent(
    first,
    change(2, {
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
    change(2, { head: 2, turns: [turn(2, "two")] }),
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
    change(5, { snapshot: true, head: 3, turns: [turn(3, "new")], earlier: entryId(3) }),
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
    change(1, {
      snapshot: true,
      head: 1,
      turns: [turn(1, "go")],
      questions: [{ id: "question_1", run: RUN, text: "Which?" }],
      live: { run: RUN, whole: true, items: [{ id: "r", kind: "text", offset: 0, text: "Hi" }] },
    }),
  );
  const next = applyChatEvent(held, progress(1));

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
  expect(transcript(view, false).at(-1)).toEqual({
    kind: "text",
    key: "a",
    text: "Again",
    live: true,
  });
});

test("live that isn't whole lists only what grew; whole live drops the rest", () => {
  let view = opened([turn(1, "go")]);

  view = applyChatEvent(
    view,
    progress(2, {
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
    progress(3, { run: RUN, items: [{ id: "x", kind: "text", offset: 5, text: "!" }] }),
  );

  expect(view.live?.items).toEqual([
    { id: "x", kind: "text", text: "reply!" },
    { id: "x", kind: "tool", text: "" },
  ]);

  view = applyChatEvent(
    view,
    progress(4, { run: RUN, whole: true, items: [{ id: "x", kind: "tool", offset: 0, text: "" }] }),
  );

  expect(view.live?.items).toEqual([{ id: "x", kind: "tool", text: "" }]);
});

test("a turn folds to the message, one line of work, the answer, and the run's card", () => {
  const view = applyChatEvent(
    null,
    change(1, {
      snapshot: true,
      head: 9,
      turns: [
        answered(
          1,
          "fix it",
          { entry: 9, text: "done" },
          {
            branch: { index: 2, count: 3 },
            work: { steps: 12, calls: 25, failed: 2 },
          },
        ),
      ],
      runs: [
        run("completed", {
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
  const rows = transcript(view, false);

  expect(rows.map((row) => row.kind)).toEqual(["user", "work", "text", "changes"]);
  expect(rows[0]).toMatchObject({ text: "fix it", branch: { index: 2, count: 3 }, cut: false });
  expect(rows[1]).toEqual({
    kind: "work",
    key: `${entryId(1)}:work`,
    text: "Worked · 12 steps · 25 tools · 2 failed",
    going: false,
  });
  expect(rows[2]).toMatchObject({ kind: "text", text: "done", live: false });
  expect(rows[3]).toMatchObject({ kind: "changes", changes: { more: 4 } });
});

test("a plain answer has no work line, and a delegated report keeps where it came from", () => {
  const view = opened([
    answered(1, "hi", { entry: 2, text: "hello" }),
    turn(3, "report", { from: "chat_child", run: OTHER_RUN }),
  ]);

  expect(transcript(view, false).map((row) => row.kind)).toEqual(["user", "text", "user"]);
  expect(transcript(view, false)[2]).toMatchObject({ from: "chat_child" });
});

test("the card and ending show after the run's last turn, and a partial run shows neither", () => {
  const card = { changes: { files: [], added: 0, removed: 0 } };
  const steered = [turn(1, "go"), turn(3, "and steer")];

  expect(snapshotRows(steered, run("stopped", card)).map((row) => row.kind)).toEqual([
    "user",
    "user",
    "changes",
    "ended",
  ]);
  expect(
    snapshotRows(steered, run(undefined, { ...card, partial: true })).map((row) => row.kind),
  ).toEqual(["user", "user"]);
});

test("a failed run ends with its reason and a stopped one says so", () => {
  const go = [turn(1, "go")];

  expect(snapshotRows(go, run("failed", { error: "no model" })).at(-1)).toMatchObject({
    kind: "ended",
    tone: "error",
    text: "no model",
  });
  expect(snapshotRows(go, run("stopped")).at(-1)).toMatchObject({
    kind: "ended",
    tone: "dim",
    text: "Stopped",
  });
});

test("the going turn's work line shows the latest call, and live work shows as one line of activity", () => {
  let view = opened([turn(1, "build it", { work: { steps: 1, calls: 1, last: "$ make" } })]);

  view = applyChatEvent(
    view,
    progress(2, {
      run: RUN,
      whole: true,
      items: [{ id: "t", kind: "thinking", offset: 0, text: "" }],
    }),
  );

  expect(transcript(view, false).slice(1)).toEqual([
    { kind: "work", key: `${entryId(1)}:work`, text: "$ make", going: true },
    { kind: "activity", key: "activity", text: "thinking…" },
  ]);

  view = applyChatEvent(
    view,
    progress(3, { run: RUN, items: [{ id: "call_1", kind: "tool", offset: 0, text: "" }] }),
  );

  expect(transcript(view, false).at(-1)).toEqual({
    kind: "activity",
    key: "activity",
    text: "running…",
  });
});

test("open work shows the steps but not the answer twice, with a running tool's output so far", () => {
  const base = opened([
    answered(1, "fix it", { entry: 4, text: "done" }, { work: { steps: 2, calls: 2 } }),
  ]);
  const work = applyWorkEvent(undefined, {
    cursor: "1",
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
        edits: [{ path: "/work/a", status: "modified", added: 1, removed: 0 }],
        more_edits: 3,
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
  const rows = transcript(view, true);

  expect(rows.map((row) => row.kind)).toEqual([
    "user",
    "work",
    "hint",
    "thinking",
    "tool",
    "tool",
    "text",
  ]);
  expect(rows[4]).toMatchObject({ summary: "$ ls", output: "boom", state: "error", moreEdits: 3 });
  expect(rows[5]).toMatchObject({ summary: "$ make", output: "compiling", state: "running" });
  expect(transcript(view, false).map((row) => row.kind)).toEqual(["user", "work", "text"]);
});

test("work events replace steps by key and add the others; a snapshot replaces them all", () => {
  const first = applyWorkEvent(undefined, {
    cursor: "1",
    snapshot: true,
    steps: [step("call:a", 2, { kind: "tool", name: "shell" })],
  });
  const landed = applyWorkEvent(first, {
    cursor: "2",
    steps: [
      step("call:a", 2, { kind: "tool", name: "shell", result: entryId(3), outcome: "ok" }),
      step(`${entryId(4)}:0`, 4, { text: "done" }),
    ],
  });

  expect(landed.steps.map((held) => [held.key, held.outcome])).toEqual([
    ["call:a", "ok"],
    [`${entryId(4)}:0`, undefined],
  ]);
  expect(applyWorkEvent(landed, { cursor: "3", snapshot: true, steps: [] }).steps).toEqual([]);
});

test("a page of older turns goes before the ones held and leaves the runs the watch keeps", () => {
  const view = applyChatEvent(
    null,
    change(1, {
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
  expect(transcript(view, false)[0]).toMatchObject({ kind: "hint", key: "earlier" });
});

test("a question with no options, or an empty list of them, wants free text", () => {
  const question = { id: "question_1" as const, run: RUN, text: "Name?" };

  expect(choices(question)).toBeNull();
  expect(choices({ ...question, options: [] })).toBeNull();
  expect(choices({ ...question, options: [{ id: "a", label: "A" }] })).toEqual([
    { id: "a", label: "A" },
  ]);
});
