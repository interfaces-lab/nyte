import { createContext, use } from "react";
import type { ChatsRow, IdChat, Result } from "@nyte-ai/sdk/server";
import type { ChatDraftItem, WorkspaceRow } from "../feeds/types.ts";
import type {
  ChatViewContext,
  FolderEntry,
  ListedChat,
  SessionViewSettings,
  ShelfHold,
  WorkspaceChats,
} from "./session-view.ts";

export type OpenIntent = "preview" | "permanent" | "background";

export interface SidebarDraftItem extends ChatDraftItem {
  readonly starting?: boolean;
}

export interface ListReveal {
  readonly revealed: (key: string) => number;
  readonly reveal: (key: string, count: number, listId: string, visibleCount: number) => void;
}

export type RemoveWorkspaceOutcome = Result<"workspaces.remove">;

export interface ChatListContextValue {
  readonly chats: readonly ChatsRow[];
  readonly loadOlder?: () => void;
  readonly workspaces: readonly WorkspaceRow[];
  readonly unavailableWorkspacePaths: ReadonlySet<string>;
  readonly groups: readonly WorkspaceChats[] | undefined;
  readonly listed: readonly ListedChat[] | undefined;
  readonly entries: readonly FolderEntry[];
  readonly drafts: readonly SidebarDraftItem[];
  readonly activeDraftId: string | undefined;
  readonly selectedChatId: IdChat | undefined;
  readonly openWorkspaceId: string | null;
  readonly view: SessionViewSettings;
  readonly setView: (next: SessionViewSettings) => void;
  readonly homeVisible: boolean;
  readonly setHomeVisible: (visible: boolean) => void;
  readonly folded: readonly (string | null)[];
  readonly setFolded: (next: readonly (string | null)[]) => void;
  readonly flat: boolean;
  readonly showDrafts: boolean;
  readonly viewContext: ChatViewContext;
  readonly askByChatId: ReadonlyMap<IdChat, string> | undefined;
  readonly hold: ShelfHold | undefined;
  readonly reveal: ListReveal;
  readonly unreachableNotice: string | undefined;
  readonly mac: boolean;
  readonly strip: boolean;
  readonly draggable: boolean;
  readonly onSelectChat: (chatId: IdChat, intent: OpenIntent) => void;
  readonly onSelectDraft?: (draftId: string) => void;
  readonly onDeleteDraft?: (draftId: string) => void;
  readonly onNewChat: (options?: { readonly folder?: string | null }) => void;
  readonly onOpenFolder?: () => void;
  readonly onRenameChat?: (chatId: IdChat, title: string) => void;
  readonly onArchiveChat?: (chatId: IdChat, archived: boolean) => void;
  readonly onArchiveChats?: (chatIds: readonly IdChat[], archived: boolean) => void;
  readonly onDeleteChat?: (chatId: IdChat) => void;
  readonly onForkChat?: (chatId: IdChat) => void;
  readonly onMarkRead?: (chatIds: readonly IdChat[]) => void;
  readonly onPinChat?: (chatId: IdChat, pinned: boolean) => void;
  readonly onOpenBeside?: (chatId: IdChat) => void;
  readonly onRemoveWorkspace?: (
    workspaceId: string,
  ) => Promise<RemoveWorkspaceOutcome | void> | RemoveWorkspaceOutcome | void;
  readonly onWarmChat?: (chatId: IdChat) => void;
}

export const ChatListContext = createContext<ChatListContextValue | undefined>(undefined);

export function useChatListContext(): ChatListContextValue | undefined {
  return use(ChatListContext);
}

export function useRequiredChatListContext(): ChatListContextValue {
  const value = use(ChatListContext);
  if (value === undefined) {
    throw new Error("ChatList subcomponents must be rendered inside <ChatList>");
  }

  return value;
}
