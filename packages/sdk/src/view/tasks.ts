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

/** A subagent or background job a chat's trays list. */
export type Task = ChildTask | JobTask;

/** A chat this chat's agents started, as the Agents tray lists it. `live` while its run goes. */
export interface ChildTask {
  readonly kind: "child";
  readonly id: IdChat;
  readonly title: string;
  readonly state: TaskState;
  readonly live: boolean;
  /** Its run ended on Stop: done, though it never finished. */
  readonly stopped: boolean;
  /** It has done something the owner hasn't read; the tray dots it once it is done. */
  readonly unread: boolean;
  /** When its going run started, or the chat itself once none goes, in ms since the epoch. */
  readonly startedAt: number;
  /** When it last changed once no run goes, in ms since the epoch. */
  readonly endedAt: number | undefined;
}

/** NEW GLUE standing in for the old `childTask`: a child from its row, side chats left out. */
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

/** Where a delegate call's subagent stands by the call alone, before its chat's row is read. */
export function toolTaskState(status: Pick<ToolStatus, "tone">): TaskState {
  return CALL_STATES[status.tone];
}

/** How many tasks wait on the owner, work, and wait out a provider error. */
export interface TaskCounts {
  readonly waiting: number;
  readonly working: number;
  readonly retrying: number;
}

/** Counts the tasks still going by state; ended ones don't count. */
export function taskCounts(tasks: readonly Pick<Task, "state">[]): TaskCounts {
  const count = (state: TaskState): number => tasks.filter((task) => task.state === state).length;

  return {
    waiting: count("waiting"),
    working: count("working") + count("background"),
    retrying: count("retrying"),
  };
}

/**
 * A job `shell` started in the background, from its activity record (`app: "job"`, ID = its
 * terminal's) and its terminal. `stopped` is a job that ended on Stop: done, never failed.
 */
export interface JobTask {
  readonly kind: "job";
  readonly id: string;
  readonly title: string;
  readonly state: TaskState;
  readonly live: boolean;
  readonly stopped: boolean;
  readonly terminal: TerminalsTerminal | undefined;
  /** The run whose agent started it. */
  readonly run: IdRun | undefined;
  /** How its terminal ended, as "Exited with code 0.", once it has. */
  readonly exit: string | undefined;
  /** The activity record's one-line status message, if any. */
  readonly note: string | undefined;
  /** When its terminal started, in ms since the epoch. */
  readonly startedAt: number | undefined;
}

/**
 * How a terminal ended, worded as the server words a job's end: its exit code, a stop, or the
 * server going down while it ran. Undefined while it runs.
 */
export function exitNote(exit: TerminalsExit | undefined): string | undefined {
  if (exit === undefined) return undefined;

  if (exit.code === undefined) return "Ended when the server stopped.";

  return exit.code < 0 ? "Exited when it was stopped." : `Exited with code ${String(exit.code)}.`;
}

/** The chat's background jobs, from their activity records and terminals. */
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
        live: record.state === "working" && (record.actions ?? []).some((a) => a.id === "stop"),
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

/** The chats with a job still running, for the sidebar's background mark. */
export function chatsWithJobs(records: readonly ActivityRecord[]): ReadonlySet<IdChat> {
  return new Set(
    records.flatMap((record) =>
      record.app === "job" && record.state === "working" && record.chat !== undefined
        ? [record.chat]
        : [],
    ),
  );
}

/** The tasks a tray shows: those going first, without ended ones the owner cleared. */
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
