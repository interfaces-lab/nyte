import { expect, test } from "vitest";
import { ServerError } from "../../src/server/client.ts";
import type { ActivityRecord, ChatsRow, TerminalsTerminal } from "../../src/server/client.ts";
import {
  callWorkflow,
  describeChildren,
  describeJobs,
  describeSubagents,
  exitNote,
  stopTask,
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

test("a child whose reply ended works on while a job it left does", () => {
  const [finished, stopped] = describeChildren(
    [child("chat_b", { status: "completed" }), child("chat_c", { status: "stopped" })],
    new Set(),
    new Set(["chat_b", "chat_c"]),
  );

  expect(finished).toMatchObject({ state: "background", live: false, endedAt: undefined });
  expect(stopped).toMatchObject({ state: "background", stopped: false, endedAt: undefined });
});

const workflow = (id: string, state: ActivityRecord["state"], title = "Check it all") => ({
  id: `chat_a/task_${id}`,
  app: "subagent",
  state,
  title,
  chat: "chat_a" as const,
});

test("a workflow's call says what its newest record does, and has only ended once no record is left", () => {
  const call = {
    args: { title: "Check it all", background: true },
    class: { kind: "delegate", role: "create", title: "Check it all", child: null },
    phase: "ok",
  } as const;
  const tasks = (...records: ActivityRecord[]) => describeSubagents(records, "chat_a");

  expect(callWorkflow(call, tasks(workflow("1", "done"), workflow("2", "working")))).toMatchObject({
    id: "chat_a/task_2",
    state: "working",
  });
  expect(callWorkflow(call, tasks(workflow("1", "error")))).toMatchObject({ state: "failed" });
  expect(callWorkflow(call, tasks(workflow("1", "working", "Another")))).toBe("ended");
  expect(callWorkflow({ ...call, phase: "running" }, [])).toBeUndefined();
  expect(callWorkflow({ ...call, class: { ...call.class, child: "chat_b" } }, [])).toBeUndefined();
});

test("stopping a child stops the run it has going, and what ended by itself is no error", async () => {
  const asked: unknown[] = [];
  const answers = new Map<string, unknown>([
    [
      "chats.read",
      {
        runs: [
          { id: "run_1", status: "completed" },
          { id: "run_2", status: "running" },
        ],
      },
    ],
    ["runs.stop", {}],
  ]);
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- answers the three calls a stop makes
  const connection = {
    call: async (method: string, params: unknown) => {
      asked.push([method, params]);
      const answer = answers.get(method);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as Parameters<typeof stopTask>[0];
  const [running] = describeChildren([child("chat_b", { status: "running" })], new Set());
  const [flow] = describeSubagents([workflow("1", "working")], "chat_a");

  if (running === undefined || flow === undefined) throw new Error("There is nothing to stop.");
  await stopTask(connection, running);
  expect(asked.at(-1)).toEqual(["runs.stop", { chat: "chat_b", run: "run_2" }]);

  answers.set("activity.act", new ServerError("not_found", "No record."));
  await stopTask(connection, flow);
  const act = ["activity.act", { id: "chat_a/task_1", action: "stop" }];

  expect(asked.at(-1)).toEqual(act);
  answers.set("activity.act", new ServerError("conflict", "The record changed."));
  await expect(stopTask(connection, flow)).rejects.toThrow("The record changed.");
  expect(asked.slice(-2)).toEqual([act, act]);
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
