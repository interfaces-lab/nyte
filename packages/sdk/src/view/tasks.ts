import type {
  ActivityRecord,
  ChatsRow,
  IdChat,
  IdRun,
  TerminalsExit,
  TerminalsTerminal,
} from "../server/client.ts";
import { parseTimestampMs, taskStateForChat } from "./format.ts";
import { rowRunStart } from "./row-mark.ts";
import { taskEnded } from "./task-state.ts";
import type { TaskState } from "./task-state.ts";
import type { ToolStatus } from "./tool-words.ts";

export type Task = ChildTask | JobTask | SubagentTask;

export interface ChildTask {
  readonly kind: "child";
  readonly id: IdChat;
  readonly title: string;
  readonly state: TaskState;
  readonly live: boolean;
  readonly stopped: boolean;
  readonly unread: boolean;
  readonly startedAt: number;
  readonly endedAt: number | undefined;
}

export function describeChildren(
  rows: readonly ChatsRow[],
  blocked: ReadonlySet<IdChat>,
): readonly ChildTask[] {
  return rows.flatMap((row) => (row.side === true ? [] : [childTask(row, blocked)]));
}

function childTask(row: ChatsRow, blocked: ReadonlySet<IdChat>): ChildTask {
  const live =
    row.status === "queued" ||
    row.status === "running" ||
    row.status === "stopping" ||
    row.status === "unresponsive";

  return {
    kind: "child",
    id: row.id,
    title: row.title,
    state: taskStateForChat(row, blocked),
    live,
    stopped: row.status === "stopped",
    unread: row.unread === true,
    startedAt: rowRunStart(row) ?? parseTimestampMs(row.created_at),
    endedAt: live ? undefined : parseTimestampMs(row.updated_at),
  };
}

const CALL_STATES = {
  running: "working",
  attention: "waiting",
  failure: "failed",
  success: "done",
  stopped: "done",
} as const satisfies Readonly<Record<ToolStatus["tone"], TaskState>>;

export function toolTaskState(status: Pick<ToolStatus, "tone">): TaskState {
  return CALL_STATES[status.tone];
}

export interface TaskCounts {
  readonly waiting: number;
  readonly working: number;
  readonly retrying: number;
}

export function taskCounts(tasks: readonly Pick<Task, "state">[]): TaskCounts {
  const count = (state: TaskState): number => tasks.filter((task) => task.state === state).length;

  return {
    waiting: count("waiting"),
    working: count("working") + count("background"),
    retrying: count("retrying"),
  };
}

/** Subagents an agent such as Claude Code runs as one workflow. Each has a chat, and the whole has a Stop. */
export interface SubagentTask {
  readonly kind: "subagent";
  readonly id: string;
  readonly title: string;
  readonly state: TaskState;
  readonly live: boolean;
  readonly stopped: false;
  readonly note: string | undefined;
}

export function describeSubagents(
  records: readonly ActivityRecord[],
  chat: IdChat,
): readonly SubagentTask[] {
  return records.flatMap((record) =>
    record.app !== "subagent" || record.chat !== chat
      ? []
      : [
          {
            kind: "subagent",
            id: record.id,
            title: record.title ?? "Subagent",
            state: jobState(record.state),
            live: canStop(record),
            stopped: false,
            note: record.state === "working" ? record.msg : undefined,
          },
        ],
  );
}

function canStop(record: ActivityRecord): boolean {
  return record.state === "working" && (record.actions ?? []).some(({ id }) => id === "stop");
}

export interface JobTask {
  readonly kind: "job";
  readonly id: string;
  readonly title: string;
  readonly state: TaskState;
  readonly live: boolean;
  readonly stopped: boolean;
  readonly terminal: TerminalsTerminal | undefined;
  readonly run: IdRun | undefined;
  readonly exit: string | undefined;
  readonly note: string | undefined;
  readonly startedAt: number | undefined;
}

export function exitNote(exit: TerminalsExit | undefined): string | undefined {
  if (exit === undefined) return undefined;

  if (exit.code === undefined) return "Ended when the server stopped.";

  return exit.code < 0 ? "Exited when it was stopped." : `Exited with code ${String(exit.code)}.`;
}

export function describeJobs(
  records: readonly ActivityRecord[],
  terminals: readonly TerminalsTerminal[] | undefined,
  chat: IdChat,
): readonly JobTask[] {
  return records.flatMap((record) => {
    if (record.app !== "job" || record.chat !== chat) return [];
    const terminal = terminals?.find((entry) => entry.id === record.id);
    const stopped = (terminal?.exit?.code ?? 0) < 0;

    return [
      {
        kind: "job",
        id: record.id,
        title: record.title ?? record.id,
        state: stopped ? "done" : jobState(record.state),
        live: canStop(record),
        stopped,
        terminal,
        run: record.run,
        exit:
          exitNote(terminal?.exit) ??
          (record.state === "done" || record.state === "error" ? record.msg : undefined),
        note: record.msg,
        startedAt: terminal === undefined ? undefined : terminal.started_at * 1000,
      },
    ];
  });
}

function jobState(state: ActivityRecord["state"]): TaskState {
  switch (state) {
    case "blocked":
      return "waiting";
    case "idle":
    case "working":
      return "working";
    case "error":
      return "failed";
    case "done":
      return "done";
  }
}

/** The chats with work going on that no run holds: jobs, and subagents an agent runs inside itself. */
export function chatsWithJobs(records: readonly ActivityRecord[]): ReadonlySet<IdChat> {
  return new Set(
    records.flatMap((record) =>
      (record.app === "job" || record.app === "subagent") &&
      record.state === "working" &&
      record.chat !== undefined
        ? [record.chat]
        : [],
    ),
  );
}

export function trayTasks<T extends Task>(
  tasks: readonly T[],
  cleared: ReadonlySet<string>,
): readonly T[] {
  return tasks
    .flatMap((task, index) =>
      taskEnded(task.state) && cleared.has(task.id) ? [] : [{ task, index }],
    )
    .toSorted(
      (left, right) => rank(left.task.state) - rank(right.task.state) || right.index - left.index,
    )
    .map((entry) => entry.task);
}

function rank(state: TaskState): number {
  if (state === "waiting") return 0;

  return taskEnded(state) ? 2 : 1;
}
