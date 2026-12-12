import type { ChatsRow, IdWorkspace, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { parseTimestampMs } from "../lib/format.ts";
import type { TaskState } from "../shared/task-mark.tsx";
import { STATUSES } from "./sidebar-view.ts";
import type {
  SessionEnvironment,
  SessionGrouping,
  SessionShelf,
  SessionSort,
  SessionStatus,
  SessionViewSettings,
} from "./sidebar-view.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

type SessionInfo = ChatsRow;

/** The mark a chat's row shows: its own run, then the work it started in the background. */
export type ChatMarks = (session: SessionInfo) => TaskState;

const NO_CHATS: ChatMarks = () => "done";

const pinned = (session: SessionInfo): boolean => session.pinned === true;

const archived = (session: SessionInfo): boolean => session.archived === true;

const createdAt = (session: SessionInfo): number => parseTimestampMs(session.created_at);

const lastActivityAt = (session: SessionInfo): number => parseTimestampMs(session.updated_at);

export interface SessionViewGroup {
  readonly key: string;
  readonly label: string | undefined;
  readonly sessions: readonly SessionInfo[];
}

const UPDATED_BUCKETS = [
  ["today", "Today", 0],
  ["yesterday", "Yesterday", 1],
  ["week", "Last 7 Days", 6],
  ["month", "Last 30 Days", 29],
  ["older", "Older", Infinity],
] as const;

export const COLLAPSED_SESSION_LIMIT = 5;

export const SESSION_PAGE_SIZE = 8;

function deriveSessionStatus(
  session: SessionInfo,
  chats: ChatMarks,
): Exclude<SessionStatus, "draft"> {
  const mark = chats(session);

  switch (mark) {
    case "waiting":
    case "failed":
      return "needs-attention";
    case "retrying":
    case "working":
      return "working";
    case "background":
    case "done":
      return session.unread === true ? "unread" : "done";
    default: {
      const _exhaustive: never = mark;

      return _exhaustive;
    }
  }
}

export interface ShelfHold {
  readonly sessionId: SessionInfo["id"];
  readonly shelf: SessionShelf;
}

export function deriveShelf(
  session: SessionInfo,
  chats: ChatMarks,
  hold: ShelfHold | undefined,
): SessionShelf {
  if (archived(session)) return "archived";

  if (hold?.sessionId === session.id && hold.shelf !== "archived") return hold.shelf;

  if (pinned(session)) return "inbox";

  const status = deriveSessionStatus(session, chats);

  switch (status) {
    case "needs-attention":
    case "unread":
      return "inbox";
    case "working":
      return "working";
    case "done":
      return "done";
    default: {
      const _exhaustive: never = status;

      return _exhaustive;
    }
  }
}

function compareCreated(left: SessionInfo, right: SessionInfo): number {
  return (
    Number(pinned(right)) - Number(pinned(left)) ||
    createdAt(right) - createdAt(left) ||
    left.id.localeCompare(right.id)
  );
}

function compareUpdated(left: SessionInfo, right: SessionInfo): number {
  return (
    Number(pinned(right)) - Number(pinned(left)) ||
    lastActivityAt(right) - lastActivityAt(left) ||
    left.id.localeCompare(right.id)
  );
}

function stageRank(session: SessionInfo, chats: ChatMarks): number {
  const mark = chats(session);

  switch (mark) {
    case "waiting":
    case "failed":
      return 0;
    case "retrying":
    case "working":
      return 1;
    case "background":
    case "done":
      return 2;
    default: {
      const _exhaustive: never = mark;

      return _exhaustive;
    }
  }
}

function sessionOrder(
  sort: SessionSort,
  chats: ChatMarks = NO_CHATS,
): (left: SessionInfo, right: SessionInfo) => number {
  switch (sort) {
    case "created":
      return compareCreated;
    case "updated":
      return compareUpdated;
    case "status":
      return (left, right) =>
        Number(pinned(right)) - Number(pinned(left)) ||
        stageRank(left, chats) - stageRank(right, chats) ||
        compareUpdated(left, right);
    default: {
      const _exhaustive: never = sort;

      return _exhaustive;
    }
  }
}

function groupSessions(
  sessions: readonly SessionInfo[],
  grouping: SessionGrouping,
  environment: SessionEnvironment,
  now: number,
  chats: ChatMarks,
): readonly SessionViewGroup[] {
  switch (grouping) {
    case "inbox":
    case "none":
    case "repository":
      return [{ key: grouping, label: undefined, sessions }];
    case "environment":
      return sessions.length === 0
        ? []
        : [{ key: environment, label: environment === "cloud" ? "Cloud" : "Local", sessions }];
    case "status": {
      const labels: Readonly<Record<SessionStatus, string>> = {
        "needs-attention": "Needs attention",
        unread: "Unread",
        working: "Working",
        draft: "Draft",
        done: "Done",
      };

      return STATUSES.flatMap((status) => {
        const members = sessions.filter(
          (session) => deriveSessionStatus(session, chats) === status,
        );

        return members.length === 0
          ? []
          : [{ key: status, label: labels[status], sessions: members }];
      });
    }

    case "updated": {
      const today = startOfDay(now);

      const bucket = (session: SessionInfo) => {
        const days = Math.round((today - startOfDay(lastActivityAt(session))) / DAY_MS);

        return UPDATED_BUCKETS.find(([, , through]) => days <= through)?.[0];
      };

      return UPDATED_BUCKETS.flatMap(([key, label]) => {
        const members = sessions.filter((session) => bucket(session) === key);

        return members.length === 0 ? [] : [{ key, label, sessions: members }];
      });
    }

    default: {
      const _exhaustive: never = grouping;

      return _exhaustive;
    }
  }
}

function startOfDay(time: number): number {
  return new Date(time).setHours(0, 0, 0, 0);
}

export function sessionsForNavigation(sessions: readonly SessionInfo[]): readonly SessionInfo[] {
  return sessions.filter((session) => session.parent === undefined && !archived(session));
}

export function sessionsForView(
  sessions: readonly SessionInfo[],
  settings: SessionViewSettings,
  environment: SessionEnvironment,
  now: number,
  chats: ChatMarks = NO_CHATS,
): readonly SessionViewGroup[] {
  if (settings.environments.length > 0 && !settings.environments.includes(environment)) return [];

  const filtered = sessions.filter(
    (session) =>
      session.parent === undefined &&
      archived(session) === settings.archived &&
      (settings.statuses.length === 0 ||
        settings.statuses.includes(deriveSessionStatus(session, chats))),
  );

  const ordered = filtered.toSorted(sessionOrder(settings.sort, chats));

  return groupSessions(ordered, settings.grouping, environment, now, chats);
}

export function folderView(
  sessions: readonly SessionInfo[],
  settings: SessionViewSettings,
  now: number,
  chats: ChatMarks,
): readonly SessionViewGroup[] {
  return sessionsForView(
    sessions.filter((session) => !pinned(session)),
    settings,
    "local",
    now,
    chats,
  );
}

export interface SessionPage {
  readonly visible: number;
  readonly next: number;
  readonly revealed: number;
}

export function sessionPage(
  total: number,
  base: number,
  revealed: number,
  selected: number,
): SessionPage {
  const fit = (count: number): number => (total - count <= 1 ? total : count);
  const shown = Math.max(base + revealed, selected + 1);
  const visible = fit(shown);

  return {
    visible,
    next: fit(shown + SESSION_PAGE_SIZE) - visible,
    revealed: shown + SESSION_PAGE_SIZE - base,
  };
}

export function hasSessionFilters(settings: SessionViewSettings): boolean {
  return settings.archived || settings.statuses.length > 0 || settings.environments.length > 0;
}

export function clearSessionFilters(settings: SessionViewSettings): SessionViewSettings {
  return {
    ...settings,
    statuses: [],
    environments: [],
    archived: false,
  };
}

export function amongOptions<T extends string>(value: unknown, options: readonly T[]): value is T {
  return options.some((option) => option === value);
}

export function toggleOption<T extends string>(
  all: readonly T[],
  selected: readonly T[],
  option: T,
  checked: boolean,
): readonly T[] {
  return all.filter((candidate) => (candidate === option ? checked : selected.includes(candidate)));
}

export interface SessionPlace {
  readonly workspace: IdWorkspace | null;
  readonly path: string | null;
}

export interface ListedChat {
  readonly place: SessionPlace;
  readonly session: SessionInfo;
}

export interface WorkspaceSessions {
  readonly workspace: IdWorkspace | null;
  readonly workspacePath: string | null;
  readonly sessions: readonly SessionInfo[];
}

function within(folder: string, path: string): boolean {
  const root = path.endsWith("/") ? path : `${path}/`;

  return folder === path || folder.startsWith(root);
}

/** The workspace a chat in `folder` works in: the one whose path is the folder or the nearest folder above it, as the server counts them. */
export function findWorkspace<W extends Pick<WorkspacesWorkspace, "id" | "path">>(
  folder: string | undefined,
  workspaces: readonly W[],
): W | undefined {
  let found: W | undefined;

  for (const candidate of workspaces) {
    if (folder === undefined || !within(folder, candidate.path)) continue;
    if (found === undefined || candidate.path.length > found.path.length) found = candidate;
  }

  return found;
}

/** Groups chats by the workspace each works in; chats in none are Home's. */
export function groupByWorkspace(
  sessions: readonly SessionInfo[],
  workspaces: readonly Pick<WorkspacesWorkspace, "id" | "path">[],
): readonly WorkspaceSessions[] {
  const groups = new Map<IdWorkspace | null, SessionInfo[]>();

  for (const session of sessions) {
    const workspace = findWorkspace(session.folder, workspaces)?.id ?? null;
    const group = groups.get(workspace) ?? [];
    group.push(session);
    groups.set(workspace, group);
  }

  return [...groups].map(([workspace, rows]) => ({
    workspace,
    workspacePath: workspaces.find((candidate) => candidate.id === workspace)?.path ?? null,
    sessions: rows,
  }));
}

export function localSessions(
  groups: readonly WorkspaceSessions[],
  workspace: IdWorkspace | null,
): readonly SessionInfo[] | undefined {
  return workspace === null
    ? groups.flatMap((group) => (group.workspacePath === null ? group.sessions : []))
    : groups.find((group) => group.workspace === workspace)?.sessions;
}

export interface ChatListing {
  readonly groups: readonly WorkspaceSessions[];
  readonly view: SessionViewSettings;
  readonly now: number;
  readonly chats: ChatMarks;
}

export function listChats({ groups, view, now, chats }: ChatListing): readonly ListedChat[] {
  const order = sessionOrder(view.sort, chats);

  return groups
    .flatMap((group) => {
      const place: SessionPlace = {
        workspace: group.workspacePath === null ? null : group.workspace,
        path: group.workspacePath,
      };

      return sessionsForView(group.sessions, view, "local", now, chats)
        .flatMap((viewGroup) => viewGroup.sessions)
        .map((session) => ({ place, session }));
    })
    .toSorted((left, right) => order(left.session, right.session));
}
