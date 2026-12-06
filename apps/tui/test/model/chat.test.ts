import { expect, test } from "bun:test";
import { applyChatEvent, choices, liveRun, transcript } from "../../src/model/chat.ts";
import { change, entry, entryId, RUN, run, says, user } from "./fixture.ts";

test("an event adds its entries, replaces the runs it names and replaces the rest", () => {
  const first = applyChatEvent(
    null,
    change(1, {
      snapshot: true,
      head: 1,
      entries: [entry(1, user("hello"))],
      runs: [run("queued")],
      inbox: [{ id: entryId(9), delivery: "queue", text: "later" }],
    }),
  );

  const second = applyChatEvent(
    first,
    change(2, { head: 2, entries: [entry(2, says("hi"))], runs: [run("completed")] }),
  );

  expect([...second.entries.keys()]).toEqual([entryId(1), entryId(2)]);
  expect(second.runs.get(RUN)?.status).toBe("completed");
  expect(second.inbox).toEqual([]);
  expect(liveRun(first)?.id).toBe(RUN);
  expect(liveRun(second)).toBeNull();
});

test("a snapshot replaces what was held", () => {
  const held = applyChatEvent(null, change(1, { head: 1, entries: [entry(1, user("old"))] }));
  const next = applyChatEvent(
    held,
    change(5, { snapshot: true, head: 3, entries: [entry(3, user("new"), { parent: 0 })] }),
  );

  expect([...next.entries.keys()]).toEqual([entryId(3)]);
});

function live(items: { id: string; kind: "text" | "tool"; offset: number; text: string }[]) {
  return change(1, { head: 1, entries: [], live: { run: RUN, items } });
}

test("live text is appended after its offset, replaced at offset 0, and dropped when unlisted", () => {
  let view = applyChatEvent(
    null,
    change(1, { snapshot: true, head: 1, entries: [entry(1, user("go"))], runs: [run("running")] }),
  );
  view = applyChatEvent(view, live([{ id: "a", kind: "text", offset: 0, text: "Hel" }]));
  view = applyChatEvent(view, live([{ id: "a", kind: "text", offset: 3, text: "lo" }]));

  expect(view.live?.items).toEqual([{ id: "a", kind: "text", text: "Hello" }]);

  view = applyChatEvent(view, live([{ id: "a", kind: "text", offset: 0, text: "Again" }]));

  expect(view.live?.items[0]?.text).toBe("Again");
  expect(transcript(view).at(-1)).toEqual({ kind: "text", key: "a", text: "Again", live: true });

  view = applyChatEvent(view, change(2, { head: 1 }));

  expect(view.live).toBeNull();
});

test("the transcript is the path to the head, with each tool call joined to its result", () => {
  const view = applyChatEvent(
    null,
    change(1, {
      snapshot: true,
      head: 4,
      runs: [
        run("completed", {
          changes: {
            files: [{ path: "/work/a.txt", added: 1, removed: 1 }],
            before: "b",
            after: "a",
          },
        }),
      ],
      entries: [
        entry(1, user("fix it")),
        entry(2, {
          role: "assistant",
          parts: [
            { type: "thinking", text: "hm" },
            { type: "tool_call", id: "call_1", name: "shell", input: { command: "ls" } },
          ],
        }),
        entry(3, {
          role: "tool",
          call: "call_1",
          name: "shell",
          outcome: "ok",
          parts: [{ type: "text", text: "a.txt\n" }],
        }),
        entry(4, says("done")),
        entry(5, user("another branch"), { parent: 0 }),
      ],
    }),
  );

  expect(transcript(view).map((row) => row.kind)).toEqual([
    "user",
    "thinking",
    "tool",
    "text",
    "changes",
  ]);
  expect(transcript(view)[2]).toMatchObject({ summary: "$ ls", output: "a.txt\n", state: "ok" });
  expect(transcript(view)[0]).toMatchObject({ text: "fix it", branch: 1, branches: 2 });
});

test("a tool call without a result yet is running and shows the output so far", () => {
  const view = applyChatEvent(
    null,
    change(1, {
      snapshot: true,
      head: 2,
      runs: [run("running")],
      entries: [
        entry(1, user("go")),
        entry(2, {
          role: "assistant",
          parts: [{ type: "tool_call", id: "call_1", name: "shell", input: { command: "make" } }],
        }),
      ],
      live: { run: RUN, items: [{ id: "call_1", kind: "tool", offset: 0, text: "compiling" }] },
    }),
  );

  expect(transcript(view).at(-1)).toMatchObject({
    kind: "tool",
    state: "running",
    output: "compiling",
  });
});

function ended(status: "failed" | "stopped") {
  return transcript(
    applyChatEvent(
      null,
      change(1, {
        snapshot: true,
        head: 1,
        entries: [entry(1, user("go"))],
        runs: [run(status, { error: "no model" })],
      }),
    ),
  ).at(-1);
}

test("a failed run ends with its reason and a stopped one says so", () => {
  expect(ended("failed")).toMatchObject({ kind: "ended", tone: "error", text: "no model" });
  expect(ended("stopped")).toMatchObject({ kind: "ended", tone: "dim", text: "Stopped" });
});

test("a question with no options, or an empty list of them, wants free text", () => {
  const question = { id: "question_1" as const, run: RUN, text: "Name?" };

  expect(choices(question)).toBeNull();
  expect(choices({ ...question, options: [] })).toBeNull();
  expect(choices({ ...question, options: [{ id: "a", label: "A" }] })).toEqual([
    { id: "a", label: "A" },
  ]);
});
