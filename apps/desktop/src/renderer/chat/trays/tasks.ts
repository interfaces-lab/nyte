import type { ActivityRecord, IdChat, TerminalsTerminal } from "@nyte-ai/sdk/server";
import { taskEnded } from "../../shared/task-mark.tsx";
import type { TaskState } from "../../shared/task-mark.tsx";

export type Task = JobTask;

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
