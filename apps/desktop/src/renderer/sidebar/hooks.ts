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

export interface ChatLine {
  readonly showUpdated: boolean;
  readonly project?: string;
}

export type RailWorkspace = WorkspacesWorkspace & { readonly available: boolean };

export type FolderEntry =
  | { readonly kind: "home" }
  | ({ readonly kind: "workspace" } & RailWorkspace);

export interface ChatListContext {
  readonly roots: readonly ChatsRow[];
  readonly groups: readonly WorkspaceSessions[];
  readonly listed: readonly ListedChat[];
  readonly entries: readonly FolderEntry[];
  readonly openWorkspace: IdWorkspace | null | undefined;
  readonly marks: ChatMarks;
  readonly settling: Settling;
  readonly rowStatus: (chat: ChatsRow) => ChatStatus;
  readonly selectedChatId: IdChat | undefined;
  readonly drafts: readonly SidebarDraft[];
  readonly draftWorkspace: (draft: SidebarDraft) => IdWorkspace | null;
  readonly activeDraftId: string | undefined;
  readonly more: boolean;
  readonly loadMore: () => void;
  readonly filtering: boolean;
  readonly renderChat: (chat: ChatsRow, line: ChatLine) => ReactElement;
  readonly renderDraft: (draft: SidebarDraft, selected: boolean) => ReactElement;
  readonly onNewChat: (folder: string | null) => void;
  readonly onMarkRead: (chatIds: readonly IdChat[]) => void;
  readonly onArchiveAll: (chatIds: readonly IdChat[]) => void;
  readonly readAll: () => Promise<readonly ChatsRow[]>;
  readonly onRemoveWorkspace: (workspace: IdWorkspace) => Promise<"ok" | "busy">;
  readonly onUpdateWorkspace: (workspace: IdWorkspace, change: WorkspaceChange) => void;
}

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

export function useFill(wants: boolean): void {
  const { more, loadMore, filtering } = useChatListContext();
  const asking = wants && more && !filtering;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Asks the server for older rows after the list renders short.
  useEffect(() => {
    if (asking) loadMore();
  });
}
