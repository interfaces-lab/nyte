import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { findWorkspace } from "@nyte-ai/sdk/view";
import { Type } from "typebox";
import type { Static } from "typebox";
import { persisted } from "../lib/persisted.ts";
import { absolutePath, workspaceFile } from "../workbench/paths.ts";

/** The narrowest the docked chat gets. */
export const DOCK_MIN = 320;

export const DOCK_DEFAULT = 448;

/** What the docked chat leaves the editor at the least, so a wide dock never hides the code. */
export const DOCK_EDITOR_MIN = 360;

const KEPT_FOLDERS = 40;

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
  readonly open: boolean;
  readonly width: number;
  readonly shows: DockShows;
}

const Kept = Type.Object({
  open: Type.Boolean(),
  width: Type.Number(),
  chat: Type.Optional(Type.String()),
  draft: Type.Optional(Type.String()),
  at: Type.Number(),
});

const KeptDocks = Type.Record(Type.String(), Kept);

type KeptDock = Static<typeof Kept>;

export type KeptDocks = Readonly<Record<string, KeptDock>>;

/** Each folder's dock, by folder. */
export const chatDocks = persisted("nyte.code.chat-docks.v1", KeptDocks, {});

/** The dock a window opens with: as the folder left it, or open on `chat` when one was asked for. */
export function openingDock(docks: KeptDocks, folder: string, chat?: IdChat): DockMemory {
  const kept = Object.hasOwn(docks, folder) ? docks[folder] : undefined;
  const shows: DockShows =
    chat !== undefined
      ? { kind: "chat", chat }
      : kept?.chat !== undefined
        ? { kind: "chat", chat: kept.chat }
        : kept?.draft !== undefined
          ? { kind: "draft", draft: kept.draft }
          : { kind: "list" };

  return {
    open: chat !== undefined || (kept?.open ?? false),
    width: kept === undefined ? DOCK_DEFAULT : clampDockWidth(kept.width),
    shows,
  };
}

/** Keeps `dock` as the folder's, dropping the folders changed longest ago past the ones kept. */
export function rememberDock(
  docks: KeptDocks,
  folder: string,
  dock: DockMemory,
  now: number,
): KeptDocks {
  const kept: KeptDock = {
    open: dock.open,
    width: dock.width,
    at: now,
    ...(dock.shows.kind === "chat" ? { chat: dock.shows.chat } : {}),
    ...(dock.shows.kind === "draft" ? { draft: dock.shows.draft } : {}),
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
