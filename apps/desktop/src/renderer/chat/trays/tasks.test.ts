import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ActivityRecord, ChatsRow, TerminalsTerminal } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import {
  chatsWithJobs,
  describeChildren,
  describeJobs,
  describeSubagents,
  taskStateForChat,
  trayTasks,
} from "@nyte-ai/sdk/view";
import { JobOutput } from "./job-output.tsx";

const terminal = (id: string, code?: number): TerminalsTerminal => ({
  id,
  folder: "/repo",
  columns: 200,
  rows: 50,
  pid: 1,
  busy: code === undefined,
  started_at: 1,
  ...(code === undefined ? {} : { exit: { code } }),
});

const record = (id: string, state: ActivityRecord["state"], chat = "chat_a"): ActivityRecord => ({
  id,
  app: "job",
  state,
  title: `job ${id}`,
  chat,
  ...(state === "working" ? { actions: [{ id: "stop", label: "Stop" }] } : {}),
});

test("a chat's jobs come from its job records; a stopped one is done, not failed", () => {
  const jobs = describeJobs(
    [
      record("t1", "working"),
      record("t2", "error"),
      record("t3", "error"),
      record("t4", "done"),
      record("t5", "working", "chat_b"),
      { id: "q", app: "agent", state: "blocked", kind: "question", chat: "chat_a" },
    ],
    [terminal("t1"), terminal("t2", -1), terminal("t3", 2), terminal("t4", 0)],
    "chat_a",
  );

  expect(jobs.map((job) => [job.id, job.state, job.live, job.stopped])).toEqual([
    ["t1", "working", true, false],
    ["t2", "done", false, true],
    ["t3", "failed", false, false],
    ["t4", "done", false, false],
  ]);
});

test("running jobs list first, newest first, and cleared finished jobs drop out", () => {
  const jobs = describeJobs(
    [record("t1", "done"), record("t2", "working"), record("t3", "working"), record("t4", "done")],
    undefined,
    "chat_a",
  );

  expect(trayTasks(jobs, new Set(["t4", "t2"])).map((job) => job.id)).toEqual(["t3", "t2", "t1"]);
});

test("only chats with a job still running carry the background mark", () => {
  expect([...chatsWithJobs([record("t1", "working"), record("t2", "done", "chat_b")])]).toEqual([
    "chat_a",
  ]);
});

test("a subagent an agent runs itself lists with what it does, and marks its chat as working in the background", () => {
  const subagent = (id: string, state: ActivityRecord["state"], msg?: string): ActivityRecord => ({
    ...record(id, state),
    app: "subagent",
    title: id,
    ...(msg === undefined ? {} : { msg }),
  });
  const records = [
    subagent("parser", "working", "Editing parse.py"),
    subagent("wrapper", "done", "Editing wrap.py"),
    { ...subagent("other", "working"), chat: "chat_b" as const },
    record("t1", "working"),
  ];

  expect(
    describeSubagents(records, "chat_a").map((task) => [
      task.title,
      task.state,
      task.live,
      task.note,
    ]),
  ).toEqual([
    ["parser", "working", true, "Editing parse.py"],
    ["wrapper", "done", false, undefined],
  ]);
  expect(chatsWithJobs(records.slice(0, 1))).toEqual(new Set(["chat_a"]));
  expect(chatsWithJobs(records.slice(1, 2))).toEqual(new Set());
});

test("a chat whose run ended while a job still runs reads as working in the background", () => {
  const jobs = chatsWithJobs([record("t1", "working")]);
  const row = { id: "chat_a", title: "a", created_at: "", updated_at: "", sequence: "1" };

  expect(taskStateForChat({ ...row, status: "completed" }, undefined, jobs)).toBe("background");
  expect(taskStateForChat({ ...row, status: "running" }, undefined, jobs)).toBe("working");
  expect(taskStateForChat({ ...row, status: "failed" }, undefined, jobs)).toBe("failed");
  expect(taskStateForChat({ ...row, id: "chat_b" }, undefined, jobs)).toBe("done");
});

test("a chat's agents list without its side chats, retrying and waiting as their rows say", () => {
  const child = (id: string, extra: Partial<ChatsRow> = {}): ChatsRow => ({
    id,
    title: id,
    parent: "chat_a",
    created_at: "2026-12-11T16:58:00.000Z",
    updated_at: "2026-12-11T16:58:00.000Z",
    sequence: "1",
    ...extra,
  });

  expect(
    describeChildren(
      [
        child("chat_busy", { status: "running", retrying: true }),
        child("chat_asks", { status: "running" }),
        child("chat_done"),
        child("chat_side", { side: true, status: "running" }),
      ],
      new Set(["chat_asks"]),
    ).map((task) => `${task.id} ${task.state} ${String(task.live)}`),
  ).toEqual(["chat_busy retrying true", "chat_asks waiting true", "chat_done done false"]);
});

test("JobOutput shows fallback status when no server terminal backs the job", () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- with no terminal the output never calls the server
  const connection = {
    call: () => Promise.reject(new Error("unexpected call")),
  } as unknown as Connection;

  expect(
    renderToStaticMarkup(
      createElement(JobOutput, {
        connection,
        terminal: undefined,
        fallback: "Running in agent terminal.",
      }),
    ),
  ).toContain("Running in agent terminal.");
  expect(
    renderToStaticMarkup(createElement(JobOutput, { connection, terminal: undefined })),
  ).toContain("No output yet.");
});
