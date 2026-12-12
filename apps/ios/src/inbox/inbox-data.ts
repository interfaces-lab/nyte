import { useEffect, useEffectEvent, useState } from "react";
import { AppState } from "react-native";
import type { SessionInfo, WorkspaceInfo } from "@nyte-ai/sdk";
import { INBOX_WINDOW } from "../activity/attention.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { useSessions, warmChat } from "../computers/live.ts";
import { projectName, useProjects } from "../composer/projects.ts";
import { workspaceProject } from "../composer/project-workspaces.ts";
import { useSaveWhenQuiet } from "../store/quiet.ts";
import { INBOX_ROWS, inboxRecord } from "../store/records.ts";
import { useShown } from "../workspace/pane.ts";
import { tickWhileForeground } from "./inbox-clock.ts";
import type { InboxShow } from "./inbox-show.ts";
import { groupByDay, daySectionTitles } from "./inbox-sections.ts";
import { sessionState, unsettled, updatedLabel } from "./sessions.ts";

const PAGE_SIZE = INBOX_WINDOW.limit;

const ROOTS = INBOX_WINDOW.parents;

const OTHER_PROJECT = "No folder";

export type WorkspaceId = SessionInfo["workspace"];

export interface InboxFilter {
  readonly search: string;
  readonly project: WorkspaceId | undefined;
  readonly show: InboxShow;
  readonly seekMatches?: boolean;
}

/** Whether the host has more chats than the list shows: none, more to ask for, or a page on its way. */
export type Paging = "complete" | "more" | "loading";

/** What the Inbox shows under its status line. */
export type InboxContent =
  | { readonly kind: "loading" }
  | { readonly kind: "unreachable" }
  | { readonly kind: "empty" }
  | { readonly kind: "noMatches" }
  | { readonly kind: "nothingShown"; readonly show: Exclude<InboxShow, "all"> }
  | { readonly kind: "emptyProject"; readonly name: string; readonly active: boolean }
  | { readonly kind: "rows"; readonly sessions: readonly SessionInfo[] };

export type Inbox = ReturnType<typeof useInbox>;

/** The Inbox's chats and connection status, read from the host while it answers and from what this iPhone saved while it doesn't. */
export function useInbox(filter: InboxFilter) {
  const { search, project, show } = filter;
  const folders = useProjects();
  const workspaces = folders.kind === "ready" ? folders.workspaces : undefined;
  const list = useSessionList(search, workspaces);
  const { status, copy } = useHostStatus(list.fresh);
  const now = useInboxClock();
  const names = projectNames(workspaces, list.savedNames);
  const projectWorkspace = (workspace: WorkspaceId) =>
    workspaceProject(workspace, workspaces ?? []);
  const nameProject = (workspace: WorkspaceId) =>
    names.get(projectWorkspace(workspace)) ?? names.get(workspace) ?? OTHER_PROJECT;
  const all = list.rows ?? [];
  const sessions = all.filter((session) => !session.archived);
  const candidates = show === "archived" ? all.filter((session) => session.archived) : sessions;
  const visible = candidates.filter(
    (session) =>
      (project === undefined || projectWorkspace(session.workspace) === project) &&
      (show !== "active" || unsettled(session)),
  );
  const live = status.kind === "live" || status.kind === "syncing";
  const view = JSON.stringify([show, project, search]);
  const [pressed, setPressed] = useState<{ view: string; shown: number }>();

  const pageAddedNoVisibleRow = pressed?.view === view && visible.length <= pressed.shown;

  const seekingMatch =
    filter.seekMatches && !visible.length && (show !== "all" || project !== undefined);
  if (list.fresh && list.paging === "more" && (pageAddedNoVisibleRow || seekingMatch)) {
    list.showMore();
  }

  const projects = new Set(folders.kind === "ready" ? folders.all.map((row) => row.id) : []);
  for (const row of all) projects.add(projectWorkspace(row.workspace));
  if (project !== undefined) projects.add(project);

  let content: InboxContent;
  if (copy.shown && !all.length) content = { kind: "unreachable" };
  else if (!list.rows) content = { kind: "loading" };
  else if (visible.length) content = { kind: "rows", sessions: visible };
  else if (!copy.shown && (list.paging === "loading" || (seekingMatch && list.paging === "more"))) {
    content = { kind: "loading" };
  } else if (search) content = { kind: "noMatches" };
  else if (project !== undefined) {
    content = { kind: "emptyProject", name: nameProject(project), active: show === "active" };
  } else if (show !== "all") content = { kind: "nothingShown", show };
  else content = { kind: "empty" };

  return {
    filter,
    content,
    paging: list.paging,
    nameProject,
    projects: [...projects].map((workspace) => ({ workspace, name: nameProject(workspace) })),
    projectWorkspace,
    sessions,
    folders,
    status,
    copy,
    staleSince: live ? undefined : (list.updatedAt ?? now),
    updated:
      status.kind === "offline" && list.updatedAt !== undefined
        ? updatedLabel(list.updatedAt, now)
        : undefined,
    now,
    showMore: () => {
      setPressed({ view, shown: visible.length });
      list.showMore();
    },
  };
}

function useSessionList(search: string, workspaces: readonly WorkspaceInfo[] | undefined) {
  const { client, store } = useHost();
  const [limit, setLimit] = useState<number>(PAGE_SIZE);
  const saved = inboxRecord.read(store.records);
  const needle = search.trim();

  const requested = useSessions(
    client,
    needle === "" ? { parents: ROOTS, limit } : { parents: ROOTS, query: needle, limit },
  );

  const smallerPage = useSessions(client, {
    parents: ROOTS,
    limit: Math.max(PAGE_SIZE, limit - PAGE_SIZE),
  });

  const pinned =
    useSessions(client, { parents: ROOTS, pinned: true, limit: Number.MAX_SAFE_INTEGER })
      ?.sessions ?? [];

  const requestedRows = requested?.sessions;
  const shown = requestedRows === undefined ? smallerPage : requested;
  const hostRows = requestedRows ?? smallerPage?.sessions;
  const fallback = hostRows ?? saved?.value.sessions;
  const query = needle.toLowerCase();
  const rows =
    requestedRows ??
    (query ? fallback?.filter((session) => session.name?.toLowerCase().includes(query)) : fallback);
  const topIds =
    needle === "" && requestedRows !== undefined
      ? requestedRows
          .filter((session) => !session.archived)
          .slice(0, 3)
          .map((session) => session.id)
      : [];
  const topKey = topIds.join(",");

  const warmTop = useEffectEvent(() => {
    for (const id of topIds) warmChat(client, id);
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- warms the top recent chats over the live socket so opening them renders immediately
  useEffect(() => {
    if (topKey === "") return;
    warmTop();
  }, [client, topKey]);

  useSaveWhenQuiet(() => {
    if (needle || !requested?.sessions) return;
    const savedAt = requested.freshness.kind === "fresh" ? Date.now() : requested.freshness.since;

    if (saved !== undefined && savedAt <= saved.savedAt) return;

    inboxRecord.write(store.records, {
      savedAt,
      value: {
        sessions: withPinned(requested.sessions, pinned).slice(0, INBOX_ROWS),
        names:
          workspaces === undefined
            ? (saved?.value.names ?? {})
            : Object.fromEntries(projectNames(workspaces, saved?.value.names)),
      },
    });
  });

  const paging: Paging = requestedRows
    ? requestedRows.length >= limit
      ? "more"
      : "complete"
    : needle || limit > PAGE_SIZE
      ? "loading"
      : "complete";

  return {
    rows: rows && !needle ? withPinned(rows, pinned) : rows,
    paging,
    fresh: shown?.freshness.kind === "fresh",
    updatedAt: !hostRows
      ? saved?.savedAt
      : shown?.freshness.kind === "stale"
        ? shown.freshness.since
        : undefined,
    savedNames: saved?.value.names,
    showMore: () => setLimit(limit + PAGE_SIZE),
  };
}

function useInboxClock(): number {
  const [now, setNow] = useState(() => Date.now());

  const shown = useShown();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the clock runs only while the Inbox is in front, as the top screen or as the sidebar
  useEffect(() => {
    if (!shown) return;

    return tickWhileForeground({ appState: AppState, tick: () => setNow(Date.now()) });
  }, [shown]);

  return now;
}

function projectNames(
  workspaces: readonly WorkspaceInfo[] | undefined,
  savedNames: Readonly<Record<string, string>> | undefined,
): ReadonlyMap<string, string> {
  const names = new Map(Object.entries(savedNames ?? {}));

  if (workspaces !== undefined) {
    for (const row of workspaces) {
      const owner = workspaceProject(row.id, workspaces);
      const project = workspaces.find((candidate) => candidate.id === owner);
      const name =
        project === undefined ? (names.get(owner) ?? projectName(row)) : projectName(project);

      names.set(row.id, name);
      names.set(owner, name);
    }
  }

  return names;
}

function withPinned(
  rows: readonly SessionInfo[],
  pinned: readonly SessionInfo[],
): readonly SessionInfo[] {
  const listed = new Set(rows.map((session) => session.id));

  return [...rows, ...pinned.filter((session) => !listed.has(session.id))];
}

type InboxItem =
  | { kind: "section"; key: string; title: string; count: number }
  | { kind: "session"; key: string; session: SessionInfo; last: boolean };

export function inboxItems({ content, filter, now }: Inbox) {
  if (content.kind !== "rows") return [];
  const { sessions } = content;
  const items: InboxItem[] = [];
  const section = (title: string, rows: readonly SessionInfo[]) => {
    if (!rows.length) return;
    items.push({ kind: "section", key: `section/${title}`, title, count: rows.length });
    rows.forEach((session, index) => {
      items.push({ kind: "session", key: session.id, session, last: index === rows.length - 1 });
    });
  };

  if (filter.show === "active") {
    const waiting: SessionInfo[] = [];
    const running: SessionInfo[] = [];
    for (const session of [...sessions].sort((a, b) => b.lastActivityAt - a.lastActivityAt)) {
      const state = sessionState(session);
      if (state === "needsYou" || state === "failed") waiting.push(session);
      else running.push(session);
    }
    section("Needs you", waiting);
    section("Running", running);
  } else {
    for (const group of groupByDay(sessions, now)) {
      section(daySectionTitles[group.section], group.items);
    }
  }

  return items;
}
