/** The state a chat, job or subagent shows as. */
export type TaskState = "working" | "retrying" | "waiting" | "background" | "failed" | "done";

/** The words for a {@linkcode TaskState}, such as "Waiting for you". */
export function taskLabel(state: TaskState): string {
  switch (state) {
    case "working":
      return "Working";
    case "retrying":
      return "Retrying";
    case "waiting":
      return "Waiting for you";
    case "background":
      return "Running in background";
    case "failed":
      return "Failed";
    case "done":
      return "Done";
    default: {
      const _exhaustive: never = state;
      return _exhaustive;
    }
  }
}

/** Whether the task is over: done or failed. */
export function taskEnded(state: TaskState): boolean {
  return state === "done" || state === "failed";
}

/** The one mark for a group of tasks: waiting on the person first, then working, then failed. */
export function groupMark(states: readonly TaskState[]): TaskState {
  if (states.includes("waiting")) return "waiting";

  if (
    states.some((state) => state === "working" || state === "retrying" || state === "background")
  ) {
    return "working";
  }

  return states.includes("failed") ? "failed" : "done";
}
