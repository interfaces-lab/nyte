import type { TaskState } from "@nyte-ai/sdk/view";
import type { SFSymbol } from "expo-symbols";
import type { Tone } from "./theme.ts";

export type RunState =
  | "working"
  | "retrying"
  | "needsYou"
  | "failed"
  | "finished"
  | "neutral"
  | "stale";

export const runStateTones = {
  working: "link",
  retrying: "warningInk",
  needsYou: "needsYou",
  failed: "errorInk",
  finished: "successInk",
  neutral: "secondaryLabel",
  stale: "secondaryLabel",
} as const satisfies Record<RunState, Tone>;

export const runStateSymbols = {
  working: "progress.indicator",
  retrying: "arrow.clockwise",
  needsYou: "questionmark.bubble.fill",
  failed: "xmark.circle.fill",
  finished: "checkmark.circle",
  neutral: "bubble.left.fill",
  stale: "progress.indicator",
} as const satisfies Record<RunState, SFSymbol>;

export const STATE_PRIORITY: Record<RunState, number> = {
  needsYou: 0,
  failed: 1,
  working: 2,
  retrying: 3,
  stale: 4,
  finished: 5,
  neutral: 6,
};

export function runState(task: TaskState): RunState {
  switch (task) {
    case "working":
    case "background":
      return "working";
    case "retrying":
      return "retrying";
    case "waiting":
      return "needsYou";
    case "failed":
      return "failed";
    case "done":
      return "finished";
    default: {
      const exhaustive: never = task;

      return exhaustive;
    }
  }
}
