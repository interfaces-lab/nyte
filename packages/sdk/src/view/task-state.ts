export type TaskState = "working" | "retrying" | "waiting" | "background" | "failed" | "done";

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

export function taskEnded(state: TaskState): boolean {
  return state === "done" || state === "failed";
}

export function groupMark(states: readonly TaskState[]): TaskState {
  if (states.includes("waiting")) return "waiting";

  if (
    states.some((state) => state === "working" || state === "retrying" || state === "background")
  ) {
    return "working";
  }

  return states.includes("failed") ? "failed" : "done";
}
