import type {
  ActivityRecord,
  ChatsChatHeader,
  ChatsLive,
  ChatsRow,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  IdChat,
  IdEntry,
  ModelsGlance,
  ModelsView,
  ResourcesCatalog,
  StoreItem,
  WorkspaceChange,
} from "@nyte-ai/sdk/server";
import type { TaskState } from "../components/task-mark.tsx";

export interface WorkspaceRow {
  readonly id: string;
  readonly path: string;
  readonly name: string;
  readonly pinned?: boolean;
  readonly exists: boolean;
  readonly git: boolean;
  readonly main?: string;
  readonly trusted: boolean;
  readonly chats: number;
}

export interface ChatsSnapshot {
  readonly chats: readonly ChatsRow[];
  readonly more: boolean;
}

export interface TurnsSnapshot {
  readonly chat: ChatsChatHeader;
  readonly head: IdEntry | undefined;
  readonly turns: readonly ChatsTurn[];
  readonly runs: readonly ChatsRunView[];
  readonly earlier: IdEntry | undefined;
  readonly inbox: readonly StoreItem[];
  readonly waiting: number;
  readonly waitingIds: readonly IdEntry[];
  readonly live: ChatsLive | undefined;
}

export interface WorkSnapshot {
  readonly head: IdEntry | undefined;
  readonly steps: readonly ChatsStep[];
  readonly earlier: string | undefined;
  readonly live: ChatsLive | undefined;
}

export interface ActivitySnapshot {
  readonly records: readonly ActivityRecord[];
}

export interface WorkspacesSnapshot {
  readonly workspaces: readonly WorkspaceRow[];
}

export interface ModelsSnapshot {
  readonly glance: ModelsGlance;
  readonly view: ModelsView | undefined;
}

export interface CatalogSnapshot {
  readonly catalog: ResourcesCatalog;
}

export interface GitSnapshot {
  readonly change: WorkspaceChange;
}

export interface ChatDraftItem {
  readonly id: string;
  readonly folder?: string;
  readonly text: string;
  readonly updatedAt: number;
}

export function taskStateForChat(chat: ChatsRow, blockedChatIds?: ReadonlySet<IdChat>): TaskState {
  if (blockedChatIds?.has(chat.id) === true || (chat.waiting ?? 0) > 0) return "waiting";
  switch (chat.status) {
    case "queued":
    case "running":
    case "stopping":
      return "working";
    case "failed":
      return "failed";
    case "stopped":
    case "completed":
    case undefined:
      return "done";
  }
}

export function chatDisplayTitle(chat: Pick<ChatsRow, "title"> | undefined): string {
  const trimmed = chat?.title.trim() ?? "";

  return trimmed.length > 0 ? trimmed : "New Chat";
}
