import type { ActivityRecord, ChatsRow, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import {
  backgroundByParent,
  chatAsks,
  chatDisplayTitle,
  chatsWithJobs,
  findWorkspace,
  formatTimeAgo,
  parseTimestampMs,
  rowMark,
  taskStateForChat,
} from "@nyte-ai/sdk/view";
import type { ChatMarks, TaskState } from "@nyte-ai/sdk/view";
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

/** Each row's mark, as the desktop sidebar draws it: its own run, then the work it started. */
export function chatMarks(
  rows: readonly ChatsRow[],
  records: readonly ActivityRecord[],
): ChatMarks {
  const blocked = new Set(chatAsks(records).keys());
  const jobs = chatsWithJobs(records);
  const background = backgroundByParent(rows, blocked);

  return (row) => rowMark(taskStateForChat(row, blocked, jobs), background.get(row.id));
}

/** When the chat last moved, in milliseconds. */
export function activityAt(row: ChatsRow): number {
  return parseTimestampMs(row.updated_at);
}

/** The inbox, sidebar and search all describe work last seen on a server that isn't live as such. */
export function sessionSummary(row: ChatsRow, mark: TaskState, stale: boolean) {
  const state = runState(mark);
  const label = mark === "done" ? "Finished" : statusLabels[mark];
  const title = chatDisplayTitle(row);

  if (stale && (state === "working" || state === "retrying")) {
    return { title, state: "stale" as const, label: `Last seen ${label.toLowerCase()}` };
  }

  return { title, state, label };
}

/** How old something is, such as "Updated 3h ago". */
export function updatedLabel(at: number, now: number, label = "Updated"): string {
  const ago = formatTimeAgo(at, now);

  if (ago === "now") return `${label} just now`;

  return /^\d/u.test(ago) ? `${label} ${ago} ago` : `${label} ${ago}`;
}

/** The tray's mark: a chat waiting on the person wins over failures and work. */
export function trayActivity(rows: readonly ChatsRow[], marks: ChatMarks) {
  let status: RunState | undefined;
  let waiting = 0;

  for (const row of rows) {
    if (row.archived === true || row.parent !== undefined) continue;
    const state = runState(marks(row));

    if (state === "needsYou") waiting++;
    else if (state === "failed" || (state === "working" && status === undefined)) status = state;
  }

  if (waiting > 0) return { status: "needsYou" as const, waiting };

  return status === undefined ? undefined : { status, waiting };
}

export interface FolderRow {
  readonly project: WorkspacesWorkspace;
  readonly status: RunState;
  readonly label: string;
  readonly latest: number;
}

/** The folder list and tray menu rank folders by urgency, then by their newest chat. */
export function foldersByActivity(
  folders: readonly WorkspacesWorkspace[],
  rows: readonly ChatsRow[],
  marks: ChatMarks,
  stale: boolean,
): FolderRow[] {
  const counts = new Map<
    string,
    { total: number; waiting: number; working: number; failed: number; latest: number }
  >();

  for (const row of rows) {
    if (row.archived === true || row.parent !== undefined) continue;
    const id = findWorkspace(row.folder, folders)?.id;

    if (id === undefined) continue;
    const count = counts.get(id) ?? { total: 0, waiting: 0, working: 0, failed: 0, latest: 0 };
    count.total++;
    count.latest = Math.max(count.latest, activityAt(row));
    const state = runState(marks(row));

    if (state === "needsYou") count.waiting++;
    else if (state === "failed") count.failed++;
    else if (state === "working" || state === "retrying") count.working++;
    counts.set(id, count);
  }

  return folders
    .map((project): FolderRow => {
      const count = counts.get(project.id);

      if (!count) return { project, latest: 0, status: "neutral", label: "Idle" };
      const { total, latest, waiting, failed, working } = count;

      if (waiting) {
        const label = waiting === 1 ? "Needs you" : `${String(waiting)} need you`;

        return { project, latest, status: "needsYou", label };
      }

      if (failed) return { project, latest, status: "failed", label: `${String(failed)} failed` };

      if (working) {
        const label = working === 1 ? "Working" : `${String(working)} working`;

        return stale
          ? { project, latest, status: "stale", label: `Last seen ${label.toLowerCase()}` }
          : { project, latest, status: "working", label };
      }

      const label = total === 1 ? "1 chat" : `${String(total)} chats`;

      return { project, latest, status: "finished", label };
    })
    .sort((a, b) => STATE_PRIORITY[a.status] - STATE_PRIORITY[b.status] || b.latest - a.latest);
}
