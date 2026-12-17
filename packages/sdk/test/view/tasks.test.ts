import { expect, test } from "vitest";
import type { ActivityRecord, ChatsRow, TerminalsTerminal } from "../../src/server/client.ts";
import {
  describeChildren,
  describeJobs,
  exitNote,
  taskCounts,
  toolTaskState,
} from "../../src/view/tasks.ts";
import type { TaskState } from "../../src/view/task-state.ts";

const child = (id: string, extra: Partial<ChatsRow> = {}): ChatsRow => ({
  id,
  title: id,
  parent: "chat_a",
  created_at: "2026-12-11T16:58:00.000Z",
  updated_at: "2026-12-11T17:01:00.000Z",
  sequence: "1",
  ...extra,
});

test("a going child times from its run's start; a settled one from its creation to its last change", () => {
  const created = Date.parse("2026-12-11T16:58:00.000Z");
  const [going, settled, stopped] = describeChildren(
    [
      child("chat_b", { status: "running", started_at: "2026-12-11T17:00:00.000Z" }),
      child("chat_c", { status: "completed", unread: true }),
      child("chat_d", { status: "stopped" }),
    ],
    new Set(),
  );

  expect(going).toMatchObject({
    live: true,
    stopped: false,
    unread: false,
    startedAt: created + 120_000,
    endedAt: undefined,
  });
  expect(settled).toMatchObject({
    live: false,
    unread: true,
    startedAt: created,
    endedAt: created + 180_000,
  });
  expect(stopped).toMatchObject({ state: "done", stopped: true });
});

const terminal = (id: string, exit?: TerminalsTerminal["exit"]): TerminalsTerminal => ({
  id,
  folder: "/repo",
  columns: 200,
  rows: 50,
  pid: 1,
  busy: exit === undefined,
  started_at: 1_765_472_280,
  ...(exit === undefined ? {} : { exit }),
});

const job = (id: string, state: ActivityRecord["state"], msg?: string): ActivityRecord => ({
  id,
  app: "job",
  state,
  title: `job ${id}`,
  chat: "chat_a",
  run: "run_a",
  ...(msg === undefined ? {} : { msg }),
});

test("a job reports the run that started it and how its terminal exited", () => {
  const jobs = describeJobs(
    [
      job("t1", "working"),
      job("t2", "error"),
      job("t3", "working", "Running in agent terminal."),
      job("t4", "error", "Exited with code 2."),
      job("t5", "done", "Exited with code 0."),
    ],
    [terminal("t1"), terminal("t2", { code: 2 })],
    "chat_a",
  );

  expect(
    jobs.map((entry) => [
      entry.id,
      entry.state,
      entry.live,
      entry.exit,
      entry.note,
      entry.startedAt,
    ]),
  ).toEqual([
    ["t1", "working", false, undefined, undefined, 1_765_472_280_000],
    ["t2", "failed", false, "Exited with code 2.", undefined, 1_765_472_280_000],
    ["t3", "working", false, undefined, "Running in agent terminal.", undefined],
    ["t4", "failed", false, "Exited with code 2.", "Exited with code 2.", undefined],
    ["t5", "done", false, "Exited with code 0.", "Exited with code 0.", undefined],
  ]);
});

test("a terminal's exit reads as the server words a job's end", () => {
  expect(exitNote(undefined)).toBeUndefined();
  expect(exitNote({ code: 0 })).toBe("Exited with code 0.");
  expect(exitNote({ code: -1 })).toBe("Exited when it was stopped.");
  expect(exitNote({})).toBe("Ended when the server stopped.");
});

test("a delegate call stands for its subagent until the subagent's row is read", () => {
  expect(toolTaskState({ tone: "running" })).toBe("working");
  expect(toolTaskState({ tone: "attention" })).toBe("waiting");
  expect(toolTaskState({ tone: "failure" })).toBe("failed");
  expect(toolTaskState({ tone: "stopped" })).toBe("done");
});

test("counts leave out ended tasks and count background work as working", () => {
  const states: readonly TaskState[] = [
    "waiting",
    "working",
    "background",
    "retrying",
    "done",
    "failed",
  ];

  expect(taskCounts(states.map((state) => ({ state })))).toEqual({
    waiting: 1,
    working: 2,
    retrying: 1,
  });
});
