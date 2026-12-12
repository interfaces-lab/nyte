import type { ChatsRow, IdChat, IdWorkspace, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { formatTimeAgo } from "@nyte-ai/sdk/view";
import type { ChatMarks } from "@nyte-ai/sdk/view";
import { projectName } from "../composer/projects.ts";
import { STATE_PRIORITY } from "../ui/run-state.ts";
import type { RunState } from "../ui/run-state.ts";
import { activityAt, foldersByActivity, sessionSummary } from "./sessions.ts";

export type InboxTabName = "home" | "agents" | "projects";

type TabContextTarget =
  | { readonly kind: "chat"; readonly sessionId: IdChat }
  | { readonly kind: "project"; readonly workspaceId: IdWorkspace; readonly unavailable: boolean };

export interface TabContextItem {
  readonly id: string;
  readonly title: string;
  readonly status: RunState;
  readonly statusLabel: string;
  readonly timestamp: string | undefined;
  readonly target: TabContextTarget;
}

/**
 * Builds up to 5 live items with run status for the long-press context menu of a bottom tab:
 * - Home: active / in-progress chats first, backfilled with recent chats.
 * - Chats: up to 5 recent chats with in-progress ones surfaced first.
 * - Projects: up to 5 projects summarized by their active chats.
 */
export function buildTabContextItems({
  tab,
  sessions,
  marks,
  workspaces,
  now,
  stale = false,
}: {
  tab: InboxTabName;
  sessions: readonly ChatsRow[];
  marks: ChatMarks;
  workspaces: readonly WorkspacesWorkspace[];
  now: number;
  stale?: boolean;
}): readonly TabContextItem[] {
  if (tab === "projects") {
    return foldersByActivity(workspaces, sessions, marks, stale)
      .slice(0, TAB_CONTEXT_LIMIT)
      .map(({ project, status, label, latest }): TabContextItem => ({
        id: project.id,
        title: projectName(project),
        status,
        statusLabel: label,
        timestamp: latest > 0 ? formatTimeAgo(latest, now) : undefined,
        target: {
          kind: "project",
          workspaceId: project.id,
          unavailable: !project.exists,
        },
      }));
  }

  const chats = sessions
    .filter((row) => row.archived !== true && row.parent === undefined)
    .map((row) => {
      const { title, state, label } = sessionSummary(row, marks(row), stale);
      return {
        id: row.id,
        title,
        state,
        label,
        lastActivityAt: activityAt(row),
        active: state !== "finished",
      };
    });
  return prioritizeContextItems(chats).map(({ id, title, state, label, lastActivityAt }) => ({
    id,
    title,
    status: state,
    statusLabel: label,
    timestamp: formatTimeAgo(lastActivityAt, now),
    target: { kind: "chat", sessionId: id },
  }));
}

export const TAB_CONTEXT_LIMIT = 5;

interface RankedContextEntry {
  readonly state: RunState;
  readonly active: boolean;
  readonly lastActivityAt: number;
}

function prioritizeContextItems<T extends RankedContextEntry>(entries: readonly T[]): readonly T[] {
  return [...entries]
    .sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;

      if (a.active && b.active) {
        const rank = STATE_PRIORITY[a.state] - STATE_PRIORITY[b.state];

        if (rank !== 0) return rank;
      }

      return b.lastActivityAt - a.lastActivityAt;
    })
    .slice(0, TAB_CONTEXT_LIMIT);
}
