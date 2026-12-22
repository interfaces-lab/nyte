import type { ChatsRow, IdChat, IdWorkspace, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { createContext, use, useEffect, useState } from "react";
import type { ReactElement } from "react";
import { preferences } from "./sidebar-view.ts";
import { usePersisted } from "../lib/persisted.ts";
import type { SidebarDraft } from "./sidebar.tsx";
import type {
  ChatMarks,
  ChatStatus,
  ListedChat,
  Settling,
  WorkspaceSessions,
} from "@nyte-ai/sdk/view";

export interface ListReveal {
  readonly revealed: (key: string) => number;
  readonly reveal: (key: string, count: number, listId: string, visibleCount: number) => void;
}

/** What a chat's row shows besides its title. */
export interface ChatLine {
  readonly showUpdated: boolean;
  /** The chat's project and status, on a second line, for a list that spans projects. */
  readonly project?: string;
}

export type RailWorkspace = WorkspacesWorkspace & { readonly available: boolean };

export type FolderEntry =
  | { readonly kind: "home" }
  | ({ readonly kind: "workspace" } & RailWorkspace);

/**
 * What the chat lists read: the rows, where they sit, and how a row draws. The sidebar derives the
 * groups, the listing and the folders once per change, and every list reads them from here.
 */
export interface ChatListContext {
  /** Root chats for the list shown: the followed ones, or the archived ones under that filter. */
  readonly roots: readonly ChatsRow[];
  /** The roots by workspace; Home's group has a null path. */
  readonly groups: readonly WorkspaceSessions[];
  /** Every root the sidebar view lets through, in its order. */
  readonly listed: readonly ListedChat[];
  /** Home, while it is shown and lists a chat, then every workspace. */
  readonly entries: readonly FolderEntry[];
  /** The workspace of the folder the window works in; null for Home or none. */
  readonly openWorkspace: IdWorkspace | null;
  readonly marks: ChatMarks;
  readonly settling: Settling;
  readonly rowStatus: (chat: ChatsRow) => ChatStatus;
  readonly selectedChatId: IdChat | undefined;
  readonly drafts: readonly SidebarDraft[];
  readonly activeDraftId: string | undefined;
  /** The server has older chats than `roots`. */
  readonly more: boolean;
  readonly loadMore: () => void;
  readonly renderChat: (chat: ChatsRow, line: ChatLine) => ReactElement;
  readonly renderDraft: (draft: SidebarDraft, selected: boolean) => ReactElement;
  readonly onNewChat: (folder: string | null) => void;
  readonly onMarkRead: (chatIds: readonly IdChat[]) => void;
  readonly onArchiveAll: (chatIds: readonly IdChat[]) => void;
  readonly onRemoveWorkspace: (workspace: IdWorkspace) => Promise<"ok" | "busy">;
  readonly onUpdateWorkspace: (workspace: IdWorkspace, change: WorkspaceChange) => void;
}

/** What `workspaces.update` changes: a name, whether it is pinned, or its place in the list. */
export interface WorkspaceChange {
  readonly name?: string;
  readonly pinned?: boolean;
  readonly position?: number;
}

export const ChatListContext = createContext<ChatListContext | undefined>(undefined);

export function useChatListContext(): ChatListContext {
  const list = use(ChatListContext);
  if (list === undefined) throw new Error("Chat lists render inside the sidebar.");
  return list;
}

export function useFlatList(): boolean {
  const { grouping } = usePersisted(preferences.sidebarView);
  const byStatus = usePersisted(preferences.byStatus);

  return byStatus || grouping === "none";
}

export function useShowDrafts(): boolean {
  const view = usePersisted(preferences.sidebarView);

  return (
    !view.archived &&
    (view.statuses.length === 0 || view.statuses.includes("draft")) &&
    (view.environments.length === 0 || view.environments.includes("local"))
  );
}

/**
 * The status each chat lists under. A finished chat settles once it is read, which opening it does,
 * so the open chat stays in Needs You until another one opens or it is settled by hand.
 */
export function useListedStatus(): (chat: ChatsRow) => ChatStatus {
  const { roots, marks, rowStatus, selectedChatId } = useChatListContext();
  const open = roots.find((chat) => chat.id === selectedChatId);
  const unsettled = open !== undefined && (open.new === true || rowStatus(open) !== "settled");
  const [hold, setHold] = useState({ chat: open?.id, unsettled });

  if (hold.chat !== open?.id || (unsettled && !hold.unsettled)) {
    setHold({ chat: open?.id, unsettled });
  }

  return (chat) => {
    const status = rowStatus(chat);
    const finished =
      marks(chat) === "done" &&
      chat.status !== "stopped" &&
      chat.settled !== true &&
      !chat.archived;

    return status === "settled" && finished && hold.unsettled && hold.chat === chat.id
      ? "needs-you"
      : status;
  };
}

export function useListReveal(): ListReveal {
  const revealed = usePersisted(preferences.sidebarRevealed);

  return {
    revealed: (key) => revealed[key] ?? 0,
    reveal: (key, count, listId, visibleCount) => {
      preferences.sidebarRevealed.set({ ...revealed, [key]: count });
      window.requestAnimationFrame(() => {
        document
          .getElementById(listId)
          ?.querySelectorAll<HTMLElement>('[data-slot="row-primary"]')
          [visibleCount]?.focus();
      });
    },
  };
}

/**
 * Asks the server for older chats while a list would show more rows than it holds. A list whose
 * rows the server may not have sent yet passes `wants`; the request waits for the rows asked
 * before.
 */
export function useFill(wants: boolean): void {
  const { more, loadMore } = useChatListContext();
  const asking = wants && more;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Asks the server for older rows after the list renders short.
  useEffect(() => {
    if (asking) loadMore();
  });
}
