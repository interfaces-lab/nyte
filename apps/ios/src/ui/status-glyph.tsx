import { css, html } from "react-strict-dom";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import type { TaskState } from "@nyte-ai/plugin/client/presentation";
import { Spinner } from "./spinner.tsx";
import { iconSizes, useTheme } from "./theme.ts";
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

const STATE_SYMBOLS = {
  needsYou: "hand.raised.fill",
  failed: "exclamationmark.circle.fill",
  finished: "checkmark.circle.fill",
  neutral: "bubble.left.fill",
} as const satisfies Record<Exclude<RunState, "working" | "retrying" | "stale">, SFSymbol>;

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

/** A run state's glyph: the moving moon while AI works, the still moon when stale, else a symbol. */
export function StatusGlyph({
  status,
  size = "row",
}: {
  status: RunState;
  size?: "chip" | "status" | "activity" | "row";
}) {
  const theme = useTheme();
  const color = theme[runStateTones[status]];

  switch (status) {
    case "working":
    case "retrying":
      return <Spinner size={iconSizes[size]} color={color} />;
    case "stale":
      return (
        <html.div style={styles.stale}>
          <Spinner size={iconSizes[size]} color={color} still />
        </html.div>
      );
    default:
      return <SymbolView name={STATE_SYMBOLS[status]} size={iconSizes[size]} tintColor={color} />;
  }
}

const styles = css.create({
  stale: { opacity: 0.6 },
});
