import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { taskStateForChat } from "../feeds/types.ts";
import type { WorkspaceRow } from "../feeds/types.ts";

export const GROUPINGS = [
  "inbox",
  "none",
  "repository",
  "updated",
  "status",
  "environment",
] as const;

export const SORTS = ["created", "updated", "status"] as const;

export const SHELVES = ["inbox", "working", "done", "archived"] as const;

export const SHOW_FIELDS = ["updated"] as const;

export const STATUSES = ["needs-attention", "unread", "working", "draft", "done"] as const;

export const ENVIRONMENTS = ["cloud", "local"] as const;

export type SessionGrouping = (typeof GROUPINGS)[number];
export type SessionSort = (typeof SORTS)[number];
export type SessionShowField = (typeof SHOW_FIELDS)[number];
export type SessionStatus = (typeof STATUSES)[number];
export type SessionEnvironment = (typeof ENVIRONMENTS)[number];
export type SessionShelf = (typeof SHELVES)[number];

export interface SessionViewSettings {
  readonly grouping: SessionGrouping;
  readonly sort: SessionSort;
  readonly show: readonly SessionShowField[];
  readonly statuses: readonly SessionStatus[];
  readonly environments: readonly SessionEnvironment[];
  readonly archived: boolean;
}

export const DEFAULT_SESSION_VIEW: SessionViewSettings = Object.freeze({
  grouping: "none",
  sort: "created",
  show: ["updated"] as const,
  statuses: [],
  environments: [],
  archived: false,
});

export interface ChatViewContext {
  readonly blockedChatIds?: ReadonlySet<IdChat>;
  readonly pinnedChatIds?: ReadonlySet<IdChat>;
  readonly createdAtByChatId?: ReadonlyMap<IdChat, number>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SessionViewGroup {
  readonly key: string;
  readonly label: string | undefined;
  readonly chats: readonly ChatsRow[];
}

const UPDATED_BUCKETS = [
  ["today", "Today", 0],
  ["yesterday", "Yesterday", 1],
  ["week", "Last 7 Days", 6],
  ["month", "Last 30 Days", 29],
  ["older", "Older", Infinity],
] as const;

export const COLLAPSED_SESSION_LIMIT = 5;

const SESSION_PAGE_SIZE = 8;

export function chatUpdatedAtMs(chat: Pick<ChatsRow, "updated_at">): number {
  const parsed = Date.parse(chat.updated_at);

  return Number.isFinite(parsed) ? parsed : 0;
}

export function chatCreatedAtMs(chat: ChatsRow, ctx?: ChatViewContext): number {
  const created = ctx?.createdAtByChatId?.get(chat.id) ?? Date.parse(chat.created_at);
  return Number.isFinite(created) ? created : chatUpdatedAtMs(chat);
}

export function chatPinned(chat: Pick<ChatsRow, "id">, ctx?: ChatViewContext): boolean {
  return ctx?.pinnedChatIds?.has(chat.id) === true;
}

export function chatUnread(chat: Pick<ChatsRow, "unread">): boolean {
  return chat.unread === true;
}

export function chatArchived(chat: Pick<ChatsRow, "archived">): boolean {
  return chat.archived === true;
}

export function chatRunning(chat: Pick<ChatsRow, "status">): boolean {
  return (
    chat.status === "queued" ||
    chat.status === "running" ||
    chat.status === "stopping" ||
    chat.status === "unresponsive"
  );
}

function deriveChatStatus(chat: ChatsRow, ctx?: ChatViewContext): Exclude<SessionStatus, "draft"> {
  const mark = taskStateForChat(chat, ctx?.blockedChatIds);

  switch (mark) {
    case "waiting":
    case "failed":
      return "needs-attention";
    case "retrying":
    case "working":
      return "working";
    case "background":
    case "done":
      return chatUnread(chat) ? "unread" : "done";
    default: {
      const _exhaustive: never = mark;

      return _exhaustive;
    }
  }
}

export interface ShelfHold {
  readonly chatId: IdChat;
  readonly shelf: SessionShelf;
}

export function deriveShelf(
  chat: ChatsRow,
  ctx: ChatViewContext | undefined,
  hold: ShelfHold | undefined,
): SessionShelf {
  if (chatArchived(chat)) return "archived";

  if (hold?.chatId === chat.id && hold.shelf !== "archived") return hold.shelf;

  if (chatPinned(chat, ctx)) return "inbox";

  const status = deriveChatStatus(chat, ctx);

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

function compareCreated(left: ChatsRow, right: ChatsRow, ctx?: ChatViewContext): number {
  return (
    Number(chatPinned(right, ctx)) - Number(chatPinned(left, ctx)) ||
    chatCreatedAtMs(right, ctx) - chatCreatedAtMs(left, ctx) ||
    left.id.localeCompare(right.id)
  );
}

function compareUpdated(left: ChatsRow, right: ChatsRow, ctx?: ChatViewContext): number {
  return (
    Number(chatPinned(right, ctx)) - Number(chatPinned(left, ctx)) ||
    chatUpdatedAtMs(right) - chatUpdatedAtMs(left) ||
    left.id.localeCompare(right.id)
  );
}

function stageRank(chat: ChatsRow, ctx?: ChatViewContext): number {
  const mark = taskStateForChat(chat, ctx?.blockedChatIds);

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
  ctx?: ChatViewContext,
): (left: ChatsRow, right: ChatsRow) => number {
  switch (sort) {
    case "created":
      return (left, right) => compareCreated(left, right, ctx);
    case "updated":
      return (left, right) => compareUpdated(left, right, ctx);
    case "status":
      return (left, right) =>
        Number(chatPinned(right, ctx)) - Number(chatPinned(left, ctx)) ||
        stageRank(left, ctx) - stageRank(right, ctx) ||
        compareUpdated(left, right, ctx);
    default: {
      const _exhaustive: never = sort;

      return _exhaustive;
    }
  }
}

function groupSessions(
  chats: readonly ChatsRow[],
  grouping: SessionGrouping,
  environment: SessionEnvironment,
  now: number,
  ctx?: ChatViewContext,
): readonly SessionViewGroup[] {
  switch (grouping) {
    case "inbox":
    case "none":
    case "repository":
      return [{ key: grouping, label: undefined, chats }];
    case "environment":
      return chats.length === 0
        ? []
        : [{ key: environment, label: environment === "cloud" ? "Cloud" : "Local", chats }];
    case "status": {
      const labels: Readonly<Record<SessionStatus, string>> = {
        "needs-attention": "Needs attention",
        unread: "Unread",
        working: "Working",
        draft: "Draft",
        done: "Done",
      };

      return STATUSES.flatMap((status) => {
        const members = chats.filter((chat) => deriveChatStatus(chat, ctx) === status);

        return members.length === 0 ? [] : [{ key: status, label: labels[status], chats: members }];
      });
    }

    case "updated": {
      const today = startOfDay(now);

      const bucket = (chat: ChatsRow) => {
        const days = Math.round((today - startOfDay(chatUpdatedAtMs(chat))) / DAY_MS);

        return UPDATED_BUCKETS.find(([, , through]) => days <= through)?.[0];
      };

      return UPDATED_BUCKETS.flatMap(([key, label]) => {
        const members = chats.filter((chat) => bucket(chat) === key);

        return members.length === 0 ? [] : [{ key, label, chats: members }];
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

export function sessionsForNavigation(chats: readonly ChatsRow[]): readonly ChatsRow[] {
  return chats.filter((chat) => chat.parent === undefined && !chatArchived(chat));
}

export function sessionsForView(
  chats: readonly ChatsRow[],
  settings: SessionViewSettings,
  environment: SessionEnvironment,
  now: number,
  ctx?: ChatViewContext,
): readonly SessionViewGroup[] {
  if (settings.environments.length > 0 && !settings.environments.includes(environment)) return [];

  const filtered = chats.filter(
    (chat) =>
      chat.parent === undefined &&
      chatArchived(chat) === settings.archived &&
      (settings.statuses.length === 0 || settings.statuses.includes(deriveChatStatus(chat, ctx))),
  );

  const ordered = filtered.toSorted(sessionOrder(settings.sort, ctx));

  return groupSessions(ordered, settings.grouping, environment, now, ctx);
}

export function folderView(
  chats: readonly ChatsRow[],
  settings: SessionViewSettings,
  now: number,
  ctx?: ChatViewContext,
): readonly SessionViewGroup[] {
  return sessionsForView(
    chats.filter((chat) => !chatPinned(chat, ctx)),
    settings,
    "local",
    now,
    ctx,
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
  readonly workspace: string | null;
  readonly path: string | null;
}

export interface ListedChat {
  readonly place: SessionPlace;
  readonly chat: ChatsRow;
}

export interface WorkspaceChats {
  readonly workspace: string | null;
  readonly workspacePath: string | null;
  readonly chats: readonly ChatsRow[];
}

export type FolderEntry =
  | { readonly kind: "home" }
  | ({ readonly kind: "workspace" } & WorkspaceRow);

export function normalizeFolderPath(folder: string | undefined | null): string | null {
  if (folder === undefined || folder === null) return null;
  const trimmed = folder.trim();
  if (trimmed.length === 0) return null;
  const stripped = trimmed.replace(/[\\/]+$/u, "");

  return stripped.length > 0 ? stripped : trimmed;
}

function findWorkspaceForFolder(
  folder: string | undefined,
  workspaces: readonly WorkspaceRow[],
  normalizedHome: string | null,
): WorkspaceRow | undefined {
  const target = normalizeFolderPath(folder);
  if (target === null) return undefined;
  if (normalizedHome !== null && target === normalizedHome) return undefined;

  for (const workspace of workspaces) {
    const wsPath = normalizeFolderPath(workspace.path);
    if (wsPath !== null && wsPath === target) return workspace;
    const mainPath = normalizeFolderPath(workspace.main);
    if (mainPath !== null && mainPath === target) return workspace;
  }

  return undefined;
}

export function groupChatsByWorkspace(
  chats: readonly ChatsRow[],
  workspaces: readonly WorkspaceRow[],
  homePath?: string,
): readonly WorkspaceChats[] {
  const normalizedHome = normalizeFolderPath(homePath);
  const byWorkspace = new Map<string | null, { path: string | null; chats: ChatsRow[] }>();

  for (const chat of chats) {
    if (chat.parent !== undefined) continue;
    const matched = findWorkspaceForFolder(chat.folder, workspaces, normalizedHome);
    const key = matched?.id ?? null;
    const existing = byWorkspace.get(key);
    if (existing !== undefined) {
      existing.chats.push(chat);
    } else {
      byWorkspace.set(key, { path: matched?.path ?? null, chats: [chat] });
    }
  }

  return [...byWorkspace].map(([workspace, entry]) => ({
    workspace,
    workspacePath: entry.path,
    chats: entry.chats,
  }));
}

export function localChats(
  groups: readonly WorkspaceChats[],
  workspace: string | null,
): readonly ChatsRow[] | undefined {
  return workspace === null
    ? groups.flatMap((group) => (group.workspacePath === null ? group.chats : []))
    : groups.find((group) => group.workspace === workspace)?.chats;
}

export interface ChatListing {
  readonly groups: readonly WorkspaceChats[];
  readonly view: SessionViewSettings;
  readonly now: number;
  readonly ctx?: ChatViewContext;
}

export function listChats({ groups, view, now, ctx }: ChatListing): readonly ListedChat[] {
  const order = sessionOrder(view.sort, ctx);

  return groups
    .flatMap((group) => {
      const place: SessionPlace = {
        workspace: group.workspacePath === null ? null : group.workspace,
        path: group.workspacePath,
      };

      return sessionsForView(group.chats, view, "local", now, ctx)
        .flatMap((viewGroup) => viewGroup.chats)
        .map((chat) => ({ place, chat }));
    })
    .toSorted((left, right) => order(left.chat, right.chat));
}

export function folderEntries({
  workspaces,
  groups,
  homeVisible,
  homePath,
  view,
  now,
  ctx,
}: {
  readonly workspaces: readonly WorkspaceRow[];
  readonly groups: readonly WorkspaceChats[];
  readonly homeVisible: boolean;
  readonly homePath?: string;
  readonly view: SessionViewSettings;
  readonly now: number;
  readonly ctx?: ChatViewContext;
}): readonly FolderEntry[] {
  const normalizedHome = normalizeFolderPath(homePath);
  const homeChats = localChats(groups, null) ?? [];
  const homeListed =
    homeVisible && folderView(homeChats, view, now, ctx).some((group) => group.chats.length > 0);

  const rail = workspaces.filter((workspace) => {
    const wsPath = normalizeFolderPath(workspace.path);

    return normalizedHome === null || wsPath !== normalizedHome;
  });

  return [
    ...(homeListed ? [{ kind: "home" } as const] : []),
    ...rail
      .toSorted((left, right) => left.name.localeCompare(right.name))
      .map((workspace) => ({ kind: "workspace", ...workspace }) as const),
  ];
}

export function neighbourChats(ordered: readonly ChatsRow[], chatId: IdChat): readonly IdChat[] {
  const index = ordered.findIndex((chat) => chat.id === chatId);

  if (index === -1) return [];

  return [ordered[index - 1], ordered[index + 1]].flatMap((chat) =>
    chat === undefined ? [] : [chat.id],
  );
}

const VIEW_STORAGE_KEY = "nyte:sidebar-view:v1";
const HOME_VISIBLE_STORAGE_KEY = "nyte:sidebar-home-visible:v1";
const FOLDED_STORAGE_KEY = "nyte:sidebar-folded:v1";

function parseOptionArray<T extends string>(value: unknown, options: readonly T[]): readonly T[] {
  if (!Array.isArray(value)) return [];

  return value.filter((item): item is T => amongOptions(item, options));
}

export function readStoredSidebarView(): SessionViewSettings {
  if (typeof window === "undefined") return DEFAULT_SESSION_VIEW;
  try {
    const raw = window.localStorage.getItem(VIEW_STORAGE_KEY);
    if (raw === null) return DEFAULT_SESSION_VIEW;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return DEFAULT_SESSION_VIEW;

    const grouping =
      "grouping" in parsed && amongOptions(parsed.grouping, GROUPINGS)
        ? parsed.grouping
        : DEFAULT_SESSION_VIEW.grouping;
    const sort =
      "sort" in parsed && amongOptions(parsed.sort, SORTS)
        ? parsed.sort
        : DEFAULT_SESSION_VIEW.sort;
    const show =
      "show" in parsed ? parseOptionArray(parsed.show, SHOW_FIELDS) : DEFAULT_SESSION_VIEW.show;
    const statuses = "statuses" in parsed ? parseOptionArray(parsed.statuses, STATUSES) : [];
    const environments =
      "environments" in parsed ? parseOptionArray(parsed.environments, ENVIRONMENTS) : [];
    const archived =
      "archived" in parsed && typeof parsed.archived === "boolean" ? parsed.archived : false;

    return { grouping, sort, show, statuses, environments, archived };
  } catch {
    return DEFAULT_SESSION_VIEW;
  }
}

export function writeStoredSidebarView(view: SessionViewSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify(view));
  } catch {
    void 0;
  }
}

export function readStoredHomeVisible(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(HOME_VISIBLE_STORAGE_KEY);
    if (raw === null) return true;
    const parsed: unknown = JSON.parse(raw);

    return typeof parsed === "boolean" ? parsed : true;
  } catch {
    return true;
  }
}

export function writeStoredHomeVisible(visible: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(HOME_VISIBLE_STORAGE_KEY, JSON.stringify(visible));
  } catch {
    void 0;
  }
}

export function readStoredFoldedWorkspaces(): readonly (string | null)[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(FOLDED_STORAGE_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    return parsed.filter(
      (item): item is string | null => item === null || typeof item === "string",
    );
  } catch {
    return [];
  }
}

export function writeStoredFoldedWorkspaces(folded: readonly (string | null)[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FOLDED_STORAGE_KEY, JSON.stringify(folded));
  } catch {
    void 0;
  }
}
