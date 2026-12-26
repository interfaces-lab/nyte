import type { ActivityRecord, ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import {
  backgroundByParent,
  chatsWithJobs,
  findWorkspace,
  rowMark,
  taskStateForChat,
} from "@nyte-ai/sdk/view";
import type { TaskState } from "@nyte-ai/sdk/view";
import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import { persisted } from "../lib/persisted.ts";
import { absolutePath, workspaceFile } from "../workbench/paths.ts";

export const DOCK_MIN = 320;

export const DOCK_DEFAULT = 448;

export const DOCK_EDITOR_MIN = 360;

const WINDOW_KEY = "nyte.code.window:chat-dock";

const KEPT_FOLDERS = 40;

const KEPT_CHATS = 20;

const KEPT_DRAFTS = 10;

export function clampDockWidth(width: number, room = Number.POSITIVE_INFINITY): number {
  const max = Math.max(DOCK_MIN, room - DOCK_EDITOR_MIN);

  return Math.max(DOCK_MIN, Math.min(max, Math.round(width)));
}

export type DockShows =
  | { readonly kind: "chat"; readonly chat: IdChat }
  | { readonly kind: "draft"; readonly draft: string }
  | { readonly kind: "list" };

export interface DockMemory {
  readonly open: boolean;
  readonly width: number;
  readonly shows: DockShows;
  readonly recent: readonly IdChat[];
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

export type KeptDocks = Readonly<Record<string, KeptDock>>;

export const chatDocks = persisted("nyte.code.chat-docks.v1", KeptDocks, {});

/** One window's own dock, which a reload brings back as its folder's can be another window's. */
export function windowDock(area: Pick<Storage, "getItem" | "setItem"> | undefined, folder: string) {
  return {
    read: (): KeptDocks | undefined => {
      try {
        const kept: unknown = JSON.parse(area?.getItem(WINDOW_KEY) ?? "null");

        return Value.Check(KeptDocks, kept) && Object.hasOwn(kept, folder) ? kept : undefined;
      } catch {
        return undefined;
      }
    },
    write: (dock: DockMemory, now: number): void => {
      const kept = JSON.stringify(rememberDock({}, folder, dock, now));

      try {
        area?.setItem(WINDOW_KEY, kept);
      } catch (cause: unknown) {
        console.warn("The window's chat dock won't outlast a reload", cause);
      }
    },
  };
}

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

export interface ChatMark {
  readonly state: TaskState;
  readonly unread: boolean;
}

/** Each chat's state as the main window's sidebar marks it, and nothing for one that is done and read. */
export function chatMarks(
  chats: readonly ChatsRow[],
  records: readonly ActivityRecord[],
): (chat: IdChat) => ChatMark | undefined {
  const blocked = new Set(
    records.flatMap((record) =>
      record.state === "blocked" && record.chat !== undefined ? [record.chat] : [],
    ),
  );
  const jobs = chatsWithJobs(records);
  const background = backgroundByParent(chats, blocked);

  return (id) => {
    const row = chats.find((chat) => chat.id === id);

    if (row === undefined) {
      return blocked.has(id) ? { state: "waiting", unread: false } : undefined;
    }
    const state = rowMark(taskStateForChat(row, blocked, jobs), background.get(id));
    const unread = row.unread === true;

    return (state === "done" || state === "failed") && !unread ? undefined : { state, unread };
  };
}

export function switcherChats(
  chats: readonly ChatsRow[],
  recent: readonly IdChat[],
): readonly ChatsRow[] {
  const shown = recent.flatMap((id) => chats.filter((chat) => chat.id === id));

  return [...shown, ...chats.filter((chat) => !recent.includes(chat.id))];
}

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

export function fileInFolder(path: string, base: string, folder: string): string | undefined {
  const inside = workspaceFile(absolutePath(path.replace(/\/$/u, ""), base), [folder]);

  return inside === undefined || inside.relative === "" ? undefined : inside.relative;
}
