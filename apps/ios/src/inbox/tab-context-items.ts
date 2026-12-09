import type { SessionId, SessionInfo, WorkspaceId, WorkspaceInfo } from "@nyte-ai/sdk";
import { workspaceProject } from "../composer/project-workspaces.ts";
import type { RunState } from "../ui/run-state.ts";
import { formatActivity, rowStatus, sessionState, unsettled } from "./sessions.ts";
import { prioritizeContextItems, STATE_PRIORITY, TAB_CONTEXT_LIMIT } from "./tab-context-rank.ts";

function workspaceLabel(workspace: WorkspaceInfo): string {
  const path = "path" in workspace.target ? workspace.target.path : workspace.target.kind;

  return path.split("/").findLast(Boolean) ?? path;
}

const UNTITLED_CHAT = "New chat";

export type InboxTabName = "home" | "agents" | "projects";

export type TabContextTarget =
  | { readonly kind: "chat"; readonly sessionId: SessionId }
  | { readonly kind: "project"; readonly workspaceId: WorkspaceId };

export interface TabContextItem {
  readonly id: string;
  readonly title: string;
  readonly status: RunState;
  readonly statusLabel: string;
  readonly timestamp: string | undefined;
  readonly target: TabContextTarget;
}

function sessionItem(
  session: SessionInfo,
  now: number,
  stale: boolean,
): TabContextItem {
  const state = sessionState(session);
  const running = state === "working" || state === "retrying";
  const shownState: RunState = stale && running ? "stale" : state;
  const label =
    stale && running ? `Last seen ${rowStatus(session).toLowerCase()}` : rowStatus(session);

  return {
    id: session.id,
    title: session.name !== null && session.name !== "" ? session.name : UNTITLED_CHAT,
    status: shownState,
    statusLabel: label,
    timestamp: formatActivity(session.lastActivityAt, now),
    target: { kind: "chat", sessionId: session.id },
  };
}

function projectItems(
  sessions: readonly SessionInfo[],
  workspaces: readonly WorkspaceInfo[],
  now: number,
  stale: boolean,
): readonly TabContextItem[] {
  const visible = sessions.filter((session) => !session.archived);
  const byProject = new Map<WorkspaceId, SessionInfo[]>();

  for (const session of visible) {
    const owner = workspaceProject(session.workspace, workspaces);
    const list = byProject.get(owner);

    if (list === undefined) byProject.set(owner, [session]);
    else list.push(session);
  }

  const primaryWorkspaces = workspaces.filter((workspace) => workspace.isolation === null);
  const candidates = primaryWorkspaces.map((workspace) => {
    const owned = byProject.get(workspace.id) ?? [];
    const active = owned.filter(unsettled);
    const states = owned.map(sessionState);
    const needsYou = states.filter((state) => state === "needsYou").length;
    const failed = states.filter((state) => state === "failed").length;
    const working = states.filter((state) => state === "working" || state === "retrying").length;
    const latest = owned.reduce((best, item) => Math.max(best, item.lastActivityAt), 0);

    let status: RunState = "neutral";
    let statusLabel = owned.length === 0 ? "Idle" : `${String(owned.length)} ${owned.length === 1 ? "chat" : "chats"}`;

    if (needsYou > 0) {
      status = "needsYou";
      statusLabel = `${String(needsYou)} ${needsYou === 1 ? "needs" : "need"} you`;
    } else if (failed > 0) {
      status = "failed";
      statusLabel = `${String(failed)} failed`;
    } else if (working > 0) {
      status = stale ? "stale" : "working";
      statusLabel = stale
        ? `Last seen ${String(working)} working`
        : `${String(working)} working`;
    } else if (owned.length > 0) {
      status = "finished";
    }

    return {
      activeCount: active.length,
      priority: STATE_PRIORITY[status],
      latest,
      item: {
        id: workspace.id,
        title: workspaceLabel(workspace),
        status,
        statusLabel,
        timestamp: latest > 0 ? formatActivity(latest, now) : undefined,
        target: { kind: "project", workspaceId: workspace.id } as const,
      },
    };
  });

  candidates.sort((a, b) => {
    if (a.activeCount > 0 !== b.activeCount > 0) return a.activeCount > 0 ? -1 : 1;
    if (a.priority !== b.priority) return a.priority - b.priority;

    return b.latest - a.latest;
  });

  return candidates.slice(0, TAB_CONTEXT_LIMIT).map((entry) => entry.item);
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
  const visible = sessions.filter((session) => !session.archived);

  switch (tab) {
    case "home":
    case "agents": {
      const ranked = prioritizeContextItems(
        visible.map((session) => ({
          session,
          state: sessionState(session),
          active: unsettled(session),
          lastActivityAt: session.lastActivityAt,
        })),
      );

      return ranked.map((entry) => sessionItem(entry.session, now, stale));
    }
    case "projects":
      return projectItems(visible, workspaces, now, stale);
    default: {
      const exhaustive: never = tab;

      return exhaustive;
    }
  }
}
