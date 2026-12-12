import type { SessionInfo, WorkspaceInfo } from "@nyte-ai/sdk";
import { backgroundLabel, mainHead, sessionMark } from "@nyte-ai/plugin/client/presentation";
import type { TaskState } from "@nyte-ai/plugin/client/presentation";
import { hasRun } from "../chat/view-helpers.ts";
import { runState } from "../ui/run-state.ts";
import type { RunState } from "../ui/run-state.ts";
import { STATE_PRIORITY } from "./tab-context-rank.ts";

export const statusLabels: Record<TaskState, string> = {
  waiting: "Needs you",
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

/** The inbox, sidebar and search all describe cached work as last seen. */
export function sessionSummary(session: SessionInfo, stale: boolean) {
  const state = sessionState(session);
  const label = rowStatus(session);
  const title = session.name || "New chat";
  if (stale && (state === "working" || state === "retrying")) {
    return { title, state: "stale" as const, label: `Last seen ${label.toLowerCase()}` };
  }
  return { title, state, label };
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
export function updatedLabel(at: number, now: number, label = "Updated"): string {
  const ago = formatActivity(at, now);

  if (ago === "Now") return `${label} just now`;

  return /^\d/u.test(ago) ? `${label} ${ago} ago` : `${label} ${ago}`;
}

/** Only live, unarchived chats contribute to the tray. An unanswered request wins
 * over failures or background work, regardless of list order. */
export function trayActivity(sessions: readonly SessionInfo[]) {
  let status: RunState | undefined;
  let waiting = 0;
  for (const session of sessions) {
    if (session.archived) continue;
    const state = sessionState(session);
    if (state === "needsYou") waiting++;
    else if (state === "failed" || (state === "working" && status === undefined)) status = state;
  }
  if (waiting > 0) return { status: "needsYou" as const, waiting };
  return status === undefined ? undefined : { status, waiting };
}

export interface FolderRow {
  project: WorkspaceInfo;
  status: RunState;
  label: string;
  latest: number;
}

/** The folder list and tray menu count worktrees under their source and rank by urgency, then recency. */
export function foldersByActivity(
  folders: readonly WorkspaceInfo[],
  sessions: readonly SessionInfo[],
  stale: boolean,
): FolderRow[] {
  const owners = new Map(folders.map(({ id, isolation }) => [id, isolation?.source ?? id]));
  const counts = new Map<
    string,
    { total: number; waiting: number; working: number; failed: number; latest: number }
  >();

  for (const chat of sessions) {
    if (chat.archived) continue;
    const id = owners.get(chat.workspace) ?? chat.workspace;
    const count = counts.get(id) ?? { total: 0, waiting: 0, working: 0, failed: 0, latest: 0 };
    count.total++;
    count.latest = Math.max(count.latest, chat.lastActivityAt);
    const state = sessionState(chat);
    if (state === "needsYou") count.waiting++;
    else if (state === "failed") count.failed++;
    else if (state === "working" || state === "retrying") count.working++;
    counts.set(id, count);
  }

  return folders
    .filter((project) => project.isolation === null)
    .map((project): FolderRow => {
      const count = counts.get(project.id);
      if (!count) return { project, latest: 0, status: "neutral", label: "Idle" };
      const { total, latest, waiting, failed, working } = count;
      if (waiting) {
        return {
          project,
          latest,
          status: "needsYou",
          label: waiting === 1 ? "Needs you" : `${String(waiting)} need you`,
        };
      }
      if (failed) return { project, latest, status: "failed", label: `${String(failed)} failed` };
      if (working) {
        const label = working === 1 ? "Working" : `${String(working)} working`;
        return {
          project,
          latest,
          status: stale ? "stale" : "working",
          label: stale ? `Last seen ${label.toLowerCase()}` : label,
        };
      }
      return {
        project,
        latest,
        status: "finished",
        label: total === 1 ? "1 chat" : `${String(total)} chats`,
      };
    })
    .sort((a, b) => STATE_PRIORITY[a.status] - STATE_PRIORITY[b.status] || b.latest - a.latest);
}
