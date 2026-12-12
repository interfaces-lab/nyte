import type { TaskState } from "@nyte-ai/sdk/view";
import type { SFSymbol } from "expo-symbols";
import type { Tone } from "./theme.ts";

/**
 * Where a chat or run stands. `stale` is work last seen running on a host that isn't live, so
 * nobody knows whether it still is.
 */
export type RunState =
  | "working"
  | "retrying"
  | "needsYou"
  | "failed"
  | "finished"
  | "neutral"
  | "stale";

/** The text tone that goes with each run state, so a label matches its glyph. */
export const runStateTones = {
  working: "link",
  retrying: "warningInk",
  needsYou: "needsYou",
  failed: "errorInk",
  finished: "successInk",
  neutral: "secondaryLabel",
  stale: "secondaryLabel",
} as const satisfies Record<RunState, Tone>;

/**
 * One mark per state, the same in every list: indeterminate progress while AI works, an arrow
 * going round while it retries, a bubble with a question when it waits on the person, a check when
 * it's done and a cross when it failed. Stale work keeps the progress mark, still and dimmed.
 */
export const runStateSymbols = {
  working: "progress.indicator",
  retrying: "arrow.clockwise",
  needsYou: "questionmark.bubble.fill",
  failed: "xmark.circle.fill",
  finished: "checkmark.circle",
  neutral: "bubble.left.fill",
  stale: "progress.indicator",
} as const satisfies Record<RunState, SFSymbol>;

/** How urgent each state is, most first, for lists that rank by it. */
export const STATE_PRIORITY: Record<RunState, number> = {
  needsYou: 0,
  failed: 1,
  working: 2,
  retrying: 3,
  stale: 4,
  finished: 5,
  neutral: 6,
};

/** The run state the presentation's task state maps to. */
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
