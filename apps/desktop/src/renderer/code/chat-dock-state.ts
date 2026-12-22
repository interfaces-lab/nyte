import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { findWorkspace } from "@nyte-ai/sdk/view";
import { Type } from "typebox";
import type { Static } from "typebox";
import { persisted } from "../lib/persisted.ts";
import { absolutePath, workspaceFile } from "../workbench/paths.ts";

/** The narrowest the docked chat gets. */
export const DOCK_MIN = 320;

/** The docked chat's width in a folder that hasn't kept one. */
export const DOCK_DEFAULT = 448;

/** What the docked chat leaves the editor at the least, so a wide dock never hides the code. */
export const DOCK_EDITOR_MIN = 360;

const KEPT_FOLDERS = 40;

const KEPT_CHATS = 20;

const KEPT_DRAFTS = 10;

/** The dock's width, between its minimum and what `room` leaves the editor. */
export function clampDockWidth(width: number, room = Number.POSITIVE_INFINITY): number {
  const max = Math.max(DOCK_MIN, room - DOCK_EDITOR_MIN);

  return Math.max(DOCK_MIN, Math.min(max, Math.round(width)));
}

/** What the dock shows: a chat, a New Chat's draft, or the folder's chats to pick from. */
export type DockShows =
  | { readonly kind: "chat"; readonly chat: IdChat }
  | { readonly kind: "draft"; readonly draft: string }
  | { readonly kind: "list" };

/** What the dock keeps for one folder on this computer. */
export interface DockMemory {
  /** Whether the dock is open beside the editor. */
  readonly open: boolean;
  /** The dock's width in pixels. */
  readonly width: number;
  /** What the dock shows when it opens. */
  readonly shows: DockShows;
  /** The chats the dock showed, the one it shows or showed last first. */
  readonly recent: readonly IdChat[];
  /** The New Chats the dock showed and left for another, the latest left first. */
  readonly drafts: readonly string[];
}

const Kept = Type.Object({
  shown: Type.Optional(Type.Boolean()),
  width: Type.Number(),
  docked: Type.Optional(Type.String()),
  draft: Type.Optional(Type.String()),
  recent: Type.Optional(Type.Array(Type.String())),
  drafts: Type.Optional(Type.Array(Type.String())),
  at: Type.Number(),
});

const KeptDocks = Type.Record(Type.String(), Kept);

type KeptDock = Static<typeof Kept>;

/** The docks kept on this computer, by folder path, as {@linkcode chatDocks} stores them. */
export type KeptDocks = Readonly<Record<string, KeptDock>>;

/**
 * Each folder's dock, by folder. Older records have `open` and `chat`, which a switch from Nyte
 * set, in place of `shown` and `docked`. They are ignored, so those docks start closed.
 */
export const chatDocks = persisted("nyte.code.chat-docks.v1", KeptDocks, {});

/** The dock a window opens with: as the folder left it, or closed when the folder kept none. */
export function openingDock(docks: KeptDocks, folder: string): DockMemory {
  const kept = Object.hasOwn(docks, folder) ? docks[folder] : undefined;
  const shows: DockShows =
    kept?.docked !== undefined
      ? { kind: "chat", chat: kept.docked }
      : kept?.draft !== undefined
        ? { kind: "draft", draft: kept.draft }
        : { kind: "list" };

  const recent = kept?.recent ?? [];

  return {
    open: kept?.shown ?? false,
    width: kept === undefined ? DOCK_DEFAULT : clampDockWidth(kept.width),
    shows,
    recent:
      shows.kind === "chat" ? [shows.chat, ...recent.filter((id) => id !== shows.chat)] : recent,
    drafts: kept?.drafts ?? [],
  };
}

/**
 * The dock open on `shows`. A chat goes first among the recent ones, so the chat it replaces is
 * next. A New Chat it replaces joins the drafts, and the dock's menu offers it while it has text.
 */
export function showInDock(dock: DockMemory, shows: DockShows): DockMemory {
  const left = dock.shows.kind === "draft" ? [dock.shows.draft] : [];
  const drafts = [...left, ...dock.drafts.filter((draft) => !left.includes(draft))]
    .filter((draft) => shows.kind !== "draft" || draft !== shows.draft)
    .slice(0, KEPT_DRAFTS);
  const recent =
    shows.kind === "chat"
      ? [shows.chat, ...dock.recent.filter((chat) => chat !== shows.chat)].slice(0, KEPT_CHATS)
      : dock.recent;

  return { ...dock, open: true, shows, recent, drafts };
}

/** The chats the dock's menu lists: the ones it showed, latest first, then the folder's others. */
export function switcherChats(
  chats: readonly ChatsRow[],
  recent: readonly IdChat[],
): readonly ChatsRow[] {
  const shown = recent.flatMap((id) => chats.filter((chat) => chat.id === id));

  return [...shown, ...chats.filter((chat) => !recent.includes(chat.id))];
}

/** Keeps `dock` as the folder's, dropping the folders changed longest ago past the ones kept. */
export function rememberDock(
  docks: KeptDocks,
  folder: string,
  dock: DockMemory,
  now: number,
): KeptDocks {
  const kept: KeptDock = {
    shown: dock.open,
    width: dock.width,
    at: now,
    ...(dock.shows.kind === "chat" ? { docked: dock.shows.chat } : {}),
    ...(dock.shows.kind === "draft" ? { draft: dock.shows.draft } : {}),
    recent: [...dock.recent],
    drafts: [...dock.drafts],
  };
  const others = Object.entries(docks)
    .filter(([key]) => key !== folder)
    .toSorted(([, left], [, right]) => right.at - left.at)
    .slice(0, KEPT_FOLDERS - 1);

  return Object.fromEntries([[folder, kept], ...others]);
}

/** The chats the dock offers for `folder`: top-level chats in it or below it, latest first. */
export function folderChats(rows: readonly ChatsRow[], folder: string): readonly ChatsRow[] {
  const here = [{ id: folder, path: folder }];

  return rows
    .filter(
      (row) =>
        row.parent === undefined &&
        row.side !== true &&
        row.archived !== true &&
        findWorkspace(row.folder, here) !== undefined,
    )
    .toSorted((left, right) => right.updated_at.localeCompare(left.updated_at));
}

/** A file a chat names as its path in `folder`, or undefined when it lies outside. */
export function fileInFolder(path: string, base: string, folder: string): string | undefined {
  const inside = workspaceFile(absolutePath(path.replace(/\/$/u, ""), base), [folder]);

  return inside === undefined || inside.relative === "" ? undefined : inside.relative;
}
