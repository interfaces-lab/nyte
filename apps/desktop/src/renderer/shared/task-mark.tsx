import { Icon } from "@nyte-ai/ui/icon";
import { Loader } from "@nyte-ai/ui/loader";
import { Spinner } from "@nyte-ai/ui/spinner";
import { glyph, radius } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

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

const styles = create({
  dot: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    boxSizing: "border-box",
    width: 8,
    height: 8,
    borderRadius: radius.pill,
    flexShrink: 0,
    pointerEvents: "none",
  },
  spinner: { width: glyph.md, height: glyph.md, color: role.buttonFill },
  icon: { width: glyph.sm, height: glyph.sm, color: role.contentSecondary },
  waitingIcon: { width: glyph.sm, height: glyph.sm, color: role.contentAccent },
  unread: { backgroundColor: role.buttonFill },
});

function stateStyle(state: TaskState) {
  switch (state) {
    case "working":
      return [intent.primary, styles.spinner];
    case "retrying":
      return [intent.warning, styles.spinner];
    case "waiting":
      return styles.waitingIcon;
    case "background":
      return styles.icon;
    case "failed":
      return [intent.danger, styles.icon];
    case "done":
      return [intent.primary, styles.unread];
    default: {
      const _exhaustive: never = state;
      return _exhaustive;
    }
  }
}

export interface TaskMarkProps {
  readonly state: TaskState;
  readonly unread?: boolean;
  readonly job?: boolean;
}

export function TaskMark({
  state,
  unread = false,
  job = false,
}: TaskMarkProps): ReactElement | null {
  if (state === "done" && !unread) return null;

  return (
    <span
      role="img"
      aria-label={state === "done" ? "Unread" : taskLabel(state)}
      {...props(styles.dot, stateStyle(state))}
    >
      {(state === "working" || state === "retrying") && (job ? <Loader /> : <Spinner />)}
      {state === "waiting" && <Icon name="bubble-question" size="sm" variant="filled" />}
      {state === "background" && <Icon name="layers" size="sm" />}
      {state === "failed" && <Icon name="warning" size="sm" variant="filled" />}
    </span>
  );
}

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
