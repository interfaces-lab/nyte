import { useEffect, useEffectEvent, useState } from "react";
import { AppState } from "react-native";
import type { SessionInfo, WorkspaceInfo } from "@nyte-ai/sdk";
import { INBOX_WINDOW } from "../activity/attention.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import type { HostStatus, StatusCopy } from "../computers/host-status.ts";
import { useSessions, warmChat } from "../computers/live.ts";
import type { ListSnapshot } from "../computers/live.ts";
import { projectName, useProjects } from "../composer/projects.ts";
import type { Projects } from "../composer/projects.ts";
import { workspaceProject } from "../composer/project-workspaces.ts";
import { useSaveWhenQuiet } from "../store/quiet.ts";
import { INBOX_ROWS, inboxRecord } from "../store/records.ts";
import { useShown } from "../workspace/pane.ts";
import { tickWhileForeground } from "./inbox-clock.ts";
import { daySectionTitles, groupByDay } from "./inbox-sections.ts";
import type { InboxShow } from "./inbox-show.ts";
import { sessionState, unsettled, updatedLabel } from "./sessions.ts";

const PAGE_SIZE = INBOX_WINDOW.limit;

const ROOTS = INBOX_WINDOW.parents;

const OTHER_PROJECT = "No project";

export type WorkspaceId = SessionInfo["workspace"];

export interface InboxFilter {
  readonly search: string;
  readonly project: WorkspaceId | undefined;
  readonly show: InboxShow;
}

export interface Project {
  readonly workspace: WorkspaceId;
  readonly name: string;
}

/** One line of the Inbox list: a section's header, or one of its chats. */
export type InboxItem =
  | {
      readonly kind: "section";
      readonly key: string;
      readonly title: string;
    }
  | {
      readonly kind: "session";
      readonly key: string;
      readonly session: SessionInfo;
      /** The chat's project, while the list shows more than one. */
      readonly project: string | undefined;
      readonly last: boolean;
    };

/** Whether the host has more chats than the list shows: none, more to ask for, or a page on its way. */
export type Paging = "complete" | "more" | "loading";

/** What the Inbox shows under its status line. */
export type InboxContent =
  | { readonly kind: "loading" }
  | { readonly kind: "unreachable" }
  | { readonly kind: "empty" }
  | { readonly kind: "noMatches" }
  | { readonly kind: "nothingShown"; readonly show: Exclude<InboxShow, "all"> }
  | { readonly kind: "emptyProject"; readonly name: string }
  | { readonly kind: "rows"; readonly items: readonly InboxItem[]; readonly paging: Paging };

export interface Inbox {
  readonly content: InboxContent;
  readonly paging: Paging;
  /** Every project with a chat, archived ones included, for the filter menu. */
  readonly projects: readonly Project[];
  /** The project that owns a workspace, including a chat's isolated worktree. */
  readonly projectWorkspace: (workspace: WorkspaceId) => WorkspaceId;
  /** The loaded chats, archived ones left out. */
  readonly sessions: readonly SessionInfo[];
  readonly folders: Projects;
  readonly status: HostStatus;
  readonly copy: StatusCopy;
  /** When the rows were last confirmed, while the host isn't live; their work then reads as last seen. */
  readonly staleSince: number | undefined;
  /** How old the rows are, which the status line adds while this iPhone is offline. */
  readonly updated: string | undefined;
  readonly now: number;
  readonly showMore: () => void;
}

interface SessionList {
  readonly rows: readonly SessionInfo[] | undefined;
  readonly paging: Paging;
  readonly fresh: boolean;
  readonly updatedAt: number | undefined;
  readonly savedNames: Readonly<Record<string, string>> | undefined;
  readonly showMore: () => void;
}

/** The Inbox's chats and connection status, read from the host while it answers and from what this iPhone saved while it doesn't. */
export function useInbox(filter: InboxFilter): Inbox {
  const folders = useProjects();
  const workspaces = folders.kind === "ready" ? folders.workspaces : undefined;
  const list = useSessionList(filter.search, workspaces);
  const { status, copy } = useHostStatus(list.fresh);
  const now = useInboxClock();
  const names = projectNames(workspaces, list.savedNames);
  const projectWorkspace = (workspace: WorkspaceId) =>
    workspaceProject(workspace, workspaces ?? []);
  const nameProject = (workspace: WorkspaceId) =>
    names.get(projectWorkspace(workspace)) ?? names.get(workspace) ?? OTHER_PROJECT;
  const all = list.rows ?? [];
  const sessions = all.filter((session) => !session.archived);
  const visible = all.filter((session) => passesFilter(session, filter, projectWorkspace));
  const live = status.kind === "live" || status.kind === "syncing";
  const view = JSON.stringify(filter);
  const [pressed, setPressed] = useState<ShowMorePress>();

  const pageAddedNoVisibleRow =
    pressed !== undefined && pressed.view === view && visible.length <= pressed.shown;

  const seekingArchived = filter.show === "archived" && visible.length === 0;

  if ((pageAddedNoVisibleRow || seekingArchived) && list.paging === "more") list.showMore();

  const unreachable =
    copy.shown &&
    (status.kind === "offline" || status.kind === "away" || status.kind === "blocked");

  return {
    paging: list.paging,
    content: inboxContent({
      rows: list.rows,
      visible,
      filter,
      unreachable,
      paging: list.paging,
      now,
      nameProject,
    }),
    projects: groupByProject(all, projectWorkspace).map((group) => ({
      workspace: group.workspace,
      name: nameProject(group.workspace),
    })),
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

interface ShowMorePress {
  readonly view: string;
  readonly shown: number;
}

function useSessionList(
  search: string,
  workspaces: readonly WorkspaceInfo[] | undefined,
): SessionList {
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
  const hostRows = requestedRows ?? withName(smallerPage?.sessions, needle);
  const rows = hostRows ?? withName(saved?.value.sessions, needle);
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
    if (needle !== "" || requested === undefined || requestedRows === undefined) return;
    const savedAt = requested.freshness.kind === "fresh" ? Date.now() : requested.freshness.since;

    if (saved !== undefined && savedAt <= saved.savedAt) return;

    inboxRecord.write(store.records, {
      savedAt,
      value: {
        sessions: withPinned(requestedRows, pinned).slice(0, INBOX_ROWS),
        names:
          workspaces === undefined
            ? (saved?.value.names ?? {})
            : Object.fromEntries(projectNames(workspaces, saved?.value.names)),
      },
    });
  });

  return {
    rows: rows !== undefined && needle === "" ? withPinned(rows, pinned) : rows,
    paging: pagingState(requestedRows, limit),
    fresh: shown?.freshness.kind === "fresh",
    updatedAt: hostRows === undefined ? saved?.savedAt : staleSince(shown),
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

function inboxContent({
  rows,
  visible,
  filter,
  unreachable,
  paging,
  now,
  nameProject,
}: {
  rows: readonly SessionInfo[] | undefined;
  visible: readonly SessionInfo[];
  filter: InboxFilter;
  unreachable: boolean;
  paging: Paging;
  now: number;
  nameProject: (workspace: WorkspaceId) => string;
}): InboxContent {
  if (rows === undefined) return unreachable ? { kind: "unreachable" } : { kind: "loading" };

  if (visible.length > 0) {
    return {
      kind: "rows",
      items: inboxItems({ sessions: visible, filter, now, nameProject }),
      paging,
    };
  }

  if (filter.search.trim() !== "") return { kind: "noMatches" };

  if (filter.show === "archived" && paging !== "complete") return { kind: "loading" };

  if (filter.show !== "all") return { kind: "nothingShown", show: filter.show };

  if (filter.project !== undefined) {
    return { kind: "emptyProject", name: nameProject(filter.project) };
  }

  return { kind: "empty" };
}

function inboxItems({
  sessions,
  filter,
  now,
  nameProject,
}: {
  sessions: readonly SessionInfo[];
  filter: InboxFilter;
  now: number;
  nameProject: (workspace: WorkspaceId) => string;
}): readonly InboxItem[] {
  const groups = filter.show === "active" ? byAttention(sessions) : byDay(sessions, now);
  const oneProject = filter.project !== undefined;

  return groups.flatMap((group): InboxItem[] => [
    { kind: "section", key: `section/${group.key}`, title: group.title },
    ...group.sessions.map((session, index): InboxItem => ({
      kind: "session",
      key: session.id,
      session,
      project: oneProject ? undefined : nameProject(session.workspace),
      last: index === group.sessions.length - 1,
    })),
  ]);
}

interface SessionGroup {
  readonly key: string;
  readonly title: string;
  readonly sessions: readonly SessionInfo[];
}

function byDay(sessions: readonly SessionInfo[], now: number): readonly SessionGroup[] {
  return groupByDay(sessions, now).map((group) => ({
    key: group.section,
    title: daySectionTitles[group.section],
    sessions: group.items,
  }));
}

function byAttention(sessions: readonly SessionInfo[]): readonly SessionGroup[] {
  const newest = [...sessions].sort((left, right) => right.lastActivityAt - left.lastActivityAt);
  const waiting = newest.filter(wantsPerson);
  const running = newest.filter((session) => !wantsPerson(session));

  return [
    { key: "needsYou", title: "Needs you", sessions: waiting },
    { key: "running", title: "Running", sessions: running },
  ].filter((group) => group.sessions.length > 0);
}

function wantsPerson(session: SessionInfo): boolean {
  const state = sessionState(session);

  return state === "needsYou" || state === "failed";
}

function groupByProject(
  sessions: readonly SessionInfo[],
  projectWorkspace: Inbox["projectWorkspace"],
) {
  const newest = [...sessions].sort(
    (left, right) =>
      Number(right.pinned) - Number(left.pinned) || right.lastActivityAt - left.lastActivityAt,
  );

  return [...new Set(newest.map((session) => projectWorkspace(session.workspace)))].map(
    (workspace) => ({
      workspace,
      sessions: newest.filter((session) => projectWorkspace(session.workspace) === workspace),
    }),
  );
}

function passesFilter(
  session: SessionInfo,
  filter: InboxFilter,
  projectWorkspace: Inbox["projectWorkspace"],
): boolean {
  if (filter.project !== undefined && projectWorkspace(session.workspace) !== filter.project) {
    return false;
  }

  switch (filter.show) {
    case "all":
      return !session.archived;
    case "active":
      return !session.archived && unsettled(session);
    case "archived":
      return session.archived;
    default: {
      const exhaustive: never = filter.show;

      return exhaustive;
    }
  }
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

function pagingState(requestedRows: readonly SessionInfo[] | undefined, limit: number): Paging {
  if (requestedRows === undefined) return limit > PAGE_SIZE ? "loading" : "complete";

  return requestedRows.length >= limit ? "more" : "complete";
}

function withPinned(
  rows: readonly SessionInfo[],
  pinned: readonly SessionInfo[],
): readonly SessionInfo[] {
  const listed = new Set(rows.map((session) => session.id));

  return [...rows, ...pinned.filter((session) => !listed.has(session.id))];
}

function withName(
  sessions: readonly SessionInfo[] | undefined,
  needle: string,
): readonly SessionInfo[] | undefined {
  if (sessions === undefined || needle === "") return sessions;
  const lowered = needle.toLowerCase();

  return sessions.filter((session) => session.name?.toLowerCase().includes(lowered) === true);
}

function staleSince(list: ListSnapshot | undefined): number | undefined {
  return list?.freshness.kind === "stale" ? list.freshness.since : undefined;
}
