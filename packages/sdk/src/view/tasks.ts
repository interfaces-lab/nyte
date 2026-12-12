import type { ActivityRecord, ChatsRow, IdChat, TerminalsTerminal } from "../server/client.ts";
import { taskStateForChat } from "./format.ts";
import { taskEnded } from "./task-state.ts";
import type { TaskState } from "./task-state.ts";

/** A subagent or background job a chat's trays list. */
export type Task = ChildTask | JobTask;

/** A chat this chat's agents started, as the Agents tray lists it. `live` while its run goes. */
export interface ChildTask {
  readonly kind: "child";
  readonly id: IdChat;
  readonly title: string;
  readonly state: TaskState;
  readonly live: boolean;
}

/** NEW GLUE standing in for the old `childTask`: a child from its row, side chats left out. */
export function describeChildren(
  rows: readonly ChatsRow[],
  blocked: ReadonlySet<IdChat>,
): readonly ChildTask[] {
  return rows.flatMap((row) =>
    row.side === true
      ? []
      : [
          {
            kind: "child",
            id: row.id,
            title: row.title,
            state: taskStateForChat(row, blocked),
            live:
              row.status === "queued" ||
              row.status === "running" ||
              row.status === "stopping" ||
              row.status === "unresponsive",
          },
        ],
  );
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
