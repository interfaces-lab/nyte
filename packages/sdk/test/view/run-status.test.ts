import { expect, test } from "vitest";
import type { ChatsRunView } from "../../src/server/client.ts";
import {
  retryLabel,
  runSpan,
  runTaskState,
  secondsUntil,
  stopControl,
  stopParams,
  takenBack,
} from "../../src/view/run-status.ts";

const run = (extra: Partial<ChatsRunView>): ChatsRunView => ({
  id: "run_a",
  created_at: "2026-12-11T16:58:00.000Z",
  ...extra,
});

test("a going run waits on the owner first, then waits out a retry, else works", () => {
  expect(runTaskState(run({ status: "running", waiting: { on: "owner" } }))).toBe("waiting");
  expect(
    runTaskState(run({ status: "running", retry: { attempt: 1, until: "", reason: "529" } })),
  ).toBe("retrying");
  expect(runTaskState(run({ status: "running", waiting: { on: "subagent" } }))).toBe("working");
  expect(runTaskState(run({ status: "queued" }))).toBe("working");
});

test("an ended run is failed or done, and a stop reads as done", () => {
  expect(runTaskState(run({ status: "failed" }))).toBe("failed");
  expect(runTaskState(run({ status: "stopped" }))).toBe("done");
  expect(runTaskState(run({ status: "completed" }))).toBe("done");
  expect(runTaskState(undefined)).toBe("done");
});

test("a run's span ends only once it has", () => {
  const start = Date.parse("2026-12-11T16:58:00.000Z");

  expect(runSpan(run({}))).toEqual({ startedAt: start, endedAt: undefined });
  expect(runSpan(run({ ended_at: "2026-12-11T17:00:05.000Z" }))).toEqual({
    startedAt: start,
    endedAt: start + 125_000,
  });
});

test("a retry counts whole seconds down to the next attempt, then says it retries", () => {
  const now = Date.parse("2026-12-11T16:58:00.000Z");

  expect(secondsUntil("2026-12-11T16:58:11.200Z", now)).toBe(12);
  expect(secondsUntil("2026-12-11T16:57:00.000Z", now)).toBe(0);
  expect(secondsUntil("not a time", now)).toBe(0);
  expect(retryLabel({ attempt: 2 }, 12)).toBe("Retrying in 12 s · attempt 3");
  expect(retryLabel({ attempt: 2 }, 0)).toBe("Retrying…");
});

test("Stop asks a going run to stop, then waits while it stops", () => {
  expect(stopControl(run({ status: "running" }), undefined)).toBe("stop");
  expect(stopControl(run({ status: "running" }), "stop")).toBe("stopping");
  expect(stopControl(run({ status: "stopping" }), undefined)).toBe("stopping");
  expect(stopParams("chat_a", run({ status: "running" }))).toEqual({
    chat: "chat_a",
    run: "run_a",
  });
});

test("a run still stopping after 10 seconds reads unresponsive, and the next Stop forces it", () => {
  expect(stopControl(run({ status: "unresponsive" }), "stop")).toBe("force");
  expect(stopControl(run({ status: "unresponsive" }), undefined)).toBe("force");
  expect(stopParams("chat_a", run({ status: "unresponsive" }))).toEqual({
    chat: "chat_a",
    run: "run_a",
    force: true,
  });
});

test("a forced stop waits for the server to answer", () => {
  expect(stopControl(run({ status: "unresponsive" }), "force")).toBe("stopping");
});

test("what a Stop took back joins the messages oldest first, with every file, and nothing means nothing", () => {
  const note = { path: "/tmp/note.txt", name: "note.txt", mime: "text/plain", size: 4 };

  expect(
    takenBack({
      withdrawn: [
        { id: "entry_a", text: "first", files: [note] },
        { id: "entry_b", text: "" },
        { id: "entry_c", text: "also" },
      ],
    }),
  ).toEqual({ text: "first\n\nalso", files: [note] });
  expect(takenBack({})).toBeUndefined();
});
