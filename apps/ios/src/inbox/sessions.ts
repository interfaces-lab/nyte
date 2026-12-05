import type { SessionInfo } from "@nyte-ai/sdk";
import { backgroundLabel, mainHead, sessionMark } from "@nyte-ai/plugin/client/presentation";
import type { TaskState } from "@nyte-ai/plugin/client/presentation";
import { hasRun } from "../chat/view-helpers.ts";
import { runState } from "../ui/run-state.ts";
import type { RunState } from "../ui/run-state.ts";

export const statusLabels: Record<TaskState, string> = {
  waiting: "Needs input",
  retrying: "Retrying",
  working: "Working",
  background: "Working in the background",
  failed: "Failed",
  done: "Ready",
};

/** The Inbox's one rule for an active chat: working, retrying, working in the background, waiting on the person, or failed. */
export function unsettled(session: SessionInfo): boolean {
  return sessionMark(session) !== "done";
}

/** A chat's run state, where a finished chat that never ran reads as new. */
export function sessionState(session: SessionInfo): RunState {
  const mark = sessionMark(session);

  return mark === "done" && !hasRun(session) ? "neutral" : runState(mark);
}

export function rowStatus(session: SessionInfo): string {
  const mark = sessionMark(session);
  const background = mainHead(session)?.background;

  if (mark === "background" && background !== undefined) {
    return backgroundLabel(background) ?? statusLabels.background;
  }

  if (mark !== "done") return statusLabels[mark];

  return hasRun(session) ? "Finished" : "New";
}

export function formatActivity(at: number, now: number): string {
  const minutes = Math.round((now - at) / 60_000);

  if (minutes < 1) return "Now";

  if (minutes < 60) return `${String(minutes)}m`;
  const hours = Math.round(minutes / 60);

  if (hours < 24) return `${String(hours)}h`;
  const days = Math.round(hours / 24);

  if (days < 7) return `${String(days)}d`;

  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** How old saved data is, such as "Updated 3h ago". */
export function updatedLabel(at: number, now: number): string {
  const ago = formatActivity(at, now);

  if (ago === "Now") return "Updated just now";

  return /^\d/u.test(ago) ? `Updated ${ago} ago` : `Updated ${ago}`;
}
