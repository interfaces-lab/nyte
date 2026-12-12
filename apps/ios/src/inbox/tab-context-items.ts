import type { SessionId, SessionInfo, WorkspaceId, WorkspaceInfo } from "@nyte-ai/sdk";
import { projectName } from "../composer/projects.ts";
import type { RunState } from "../ui/run-state.ts";
import { foldersByActivity, formatActivity, sessionSummary } from "./sessions.ts";
import { prioritizeContextItems, TAB_CONTEXT_LIMIT } from "./tab-context-rank.ts";

export type InboxTabName = "home" | "agents" | "projects";

export type TabContextTarget =
  | { readonly kind: "chat"; readonly sessionId: SessionId }
  | { readonly kind: "project"; readonly workspaceId: WorkspaceId; readonly unavailable: boolean };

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
  workspaces,
  now,
  stale = false,
}: {
  tab: InboxTabName;
  sessions: readonly SessionInfo[];
  workspaces: readonly WorkspaceInfo[];
  now: number;
  stale?: boolean;
}): readonly TabContextItem[] {
  if (tab === "projects") {
    return foldersByActivity(workspaces, sessions, stale)
      .slice(0, TAB_CONTEXT_LIMIT)
      .map(({ project, status, label, latest }): TabContextItem => ({
        id: project.id,
        title: projectName(project),
        status,
        statusLabel: label,
        timestamp: latest > 0 ? formatActivity(latest, now) : undefined,
        target: {
          kind: "project",
          workspaceId: project.id,
          unavailable: project.availability.kind !== "available",
        },
      }));
  }

  const chats = sessions
    .filter((session) => !session.archived)
    .map((session) => {
      const { title, state, label } = sessionSummary(session, stale);
      return {
        id: session.id,
        title,
        state,
        label,
        lastActivityAt: session.lastActivityAt,
        active: state !== "finished" && state !== "neutral",
      };
    });
  return prioritizeContextItems(chats).map(({ id, title, state, label, lastActivityAt }) => ({
    id,
    title,
    status: state,
    statusLabel: label,
    timestamp: formatActivity(lastActivityAt, now),
    target: { kind: "chat", sessionId: id },
  }));
}
