import type { SessionInfo, WorkspaceInfo } from "@nyte-ai/sdk";
import { useState } from "react";
import { sessionMark } from "@nyte-ai/plugin/client/presentation";
import type { TaskState } from "@nyte-ai/plugin/client/presentation";
import { useHost } from "../computers/host-context.tsx";
import { useSessions } from "../computers/live.ts";
import type { ListSnapshot } from "../computers/live.ts";
import { hasRun } from "../chat/view-helpers.ts";
import { workspaceName } from "../composer/workspace-menu.ts";
import { useSaveWhenQuiet } from "../store/quiet.ts";
import { INBOX_ROWS, inboxRecord } from "../store/records.ts";

const PAGE = 50;

type SessionListState =
  | { kind: "loading" }
  | {
      kind: "ready";
      sessions: readonly SessionInfo[];
      moreOnHost: boolean;
    };

export const statusLabels: Record<TaskState, string> = {
  waiting: "Needs input",
  retrying: "Retrying",
  working: "Working",
  background: "Working in the background",
  failed: "Failed",
  done: "Ready",
};

export function inProgress(session: SessionInfo): boolean {
  const mark = sessionMark(session);

  return mark === "working" || mark === "retrying";
}

/** The Inbox's one rule for an active chat: anything but done, so working, retrying, working in the background, waiting on the person, or failed. */
export function unsettled(session: SessionInfo): boolean {
  return sessionMark(session) !== "done";
}

export function needsInput(session: SessionInfo): boolean {
  return sessionMark(session) === "waiting";
}

export interface ProjectGroup {
  readonly workspace: SessionInfo["workspace"];
  readonly sessions: readonly SessionInfo[];
}

/** Groups by workspace, newest first, with pinned chats at the top of their group. */
export function groupByProject(sessions: readonly SessionInfo[]): readonly ProjectGroup[] {
  const newest = [...sessions].sort(
    (left, right) =>
      Number(right.pinned) - Number(left.pinned) || right.lastActivityAt - left.lastActivityAt,
  );

  const order = [...new Set(newest.map((session) => session.workspace))];

  return order.map((workspace) => ({
    workspace,
    sessions: newest.filter((session) => session.workspace === workspace),
  }));
}

export function rowStatus(session: SessionInfo): string {
  const mark = sessionMark(session);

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

/**
 * The Inbox's sessions, kept live. Show more raises the window by a page. While a larger page or a
 * search loads, the default window a page smaller stands in, filtered by name while searching, and
 * until the host answers, the rows the host store saved do. The default list is saved at quiet
 * moments.
 */
export function useSessionList(input: {
  readonly search: string;
  readonly workspaces: readonly WorkspaceInfo[] | undefined;
}) {
  const { client, store } = useHost();
  const [limit, setLimit] = useState(PAGE);
  const saved = inboxRecord.read(store.records);
  const needle = input.search.trim();
  const roots = { kind: "roots" } as const;

  const listed = useSessions(
    client,
    needle === "" ? { parents: roots, limit } : { parents: roots, query: needle, limit },
  );

  const previous = useSessions(client, { parents: roots, limit: Math.max(PAGE, limit - PAGE) });

  const pinned = useSessions(client, {
    parents: roots,
    pinned: true,
    limit: Number.MAX_SAFE_INTEGER,
  })?.sessions;

  const showing = listed?.sessions !== undefined ? listed : previous;
  const current = showing === listed ? listed?.sessions : namedRows(previous?.sessions, needle);
  const rows = current ?? namedRows(saved?.value.sessions, needle);
  const shown = new Set(rows?.map((session) => session.id));

  useSaveWhenQuiet(() => {
    if (needle !== "" || listed?.sessions === undefined) return;
    const savedAt = confirmedAt(listed);

    if (saved !== undefined && savedAt <= saved.savedAt) return;
    const ids = new Set(listed.sessions.map((session) => session.id));

    inboxRecord.write(store.records, {
      savedAt,
      value: {
        sessions: [
          ...listed.sessions,
          ...(pinned ?? []).filter((session) => !ids.has(session.id)),
        ].slice(0, INBOX_ROWS),
        names:
          input.workspaces === undefined
            ? (saved?.value.names ?? {})
            : Object.fromEntries(input.workspaces.map((row) => [row.id, workspaceName(row)])),
      },
    });
  });

  const list: SessionListState =
    rows === undefined
      ? { kind: "loading" }
      : {
          kind: "ready",
          sessions:
            needle === ""
              ? [...rows, ...(pinned ?? []).filter((session) => !shown.has(session.id))]
              : rows,
          moreOnHost: listed?.sessions !== undefined && listed.sessions.length >= limit,
        };

  return {
    list,
    busy: listed?.sessions === undefined && rows !== undefined,
    fresh: showing?.freshness.kind === "fresh",
    updatedAt: current === undefined ? saved?.savedAt : staleSince(showing),
    names: saved?.value.names,
    more: () => setLimit(limit + PAGE),
  };
}

function namedRows(
  sessions: readonly SessionInfo[] | undefined,
  needle: string,
): readonly SessionInfo[] | undefined {
  if (sessions === undefined || needle === "") return sessions;
  const lowered = needle.toLowerCase();

  return sessions.filter((session) => session.name?.toLowerCase().includes(lowered) === true);
}

function confirmedAt(list: ListSnapshot): number {
  return list.freshness.kind === "fresh" ? Date.now() : list.freshness.since;
}

function staleSince(list: ListSnapshot | undefined): number | undefined {
  return list?.freshness.kind === "stale" ? list.freshness.since : undefined;
}
