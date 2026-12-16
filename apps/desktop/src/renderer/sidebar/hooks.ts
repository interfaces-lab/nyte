import type { ChatsRow, IdChat, IdWorkspace, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { createContext, use, useEffect, useState } from "react";
import type { ReactElement } from "react";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { preferences } from "./sidebar-view.ts";
import { usePersisted } from "../lib/persisted.ts";
import type { SidebarDraft } from "./sidebar.tsx";
import {
  deriveShelf,
  findWorkspace,
  folderView,
  groupByWorkspace,
  listChats,
  localSessions,
} from "@nyte-ai/sdk/view";
import type {
  ChatMarks,
  ListedChat,
  SessionPlace,
  ShelfHold,
  WorkspaceSessions,
} from "@nyte-ai/sdk/view";

export interface ListReveal {
  readonly revealed: (key: string) => number;
  readonly reveal: (key: string, count: number, listId: string, visibleCount: number) => void;
}

export type RailWorkspace = WorkspacesWorkspace & { readonly available: boolean };

export type FolderEntry =
  | { readonly kind: "home" }
  | ({ readonly kind: "workspace" } & RailWorkspace);

export type ListDraft = SidebarDraft;

interface OpenDrafts {
  readonly drafts: readonly ListDraft[];
  readonly activeDraftId: string | undefined;
}

/** What the chat lists read: the rows, where they sit, and how a row draws. */
export interface ChatListContext {
  /** Root chats for the list shown: the followed ones, or the archived ones under that filter. */
  readonly roots: readonly ChatsRow[];
  readonly workspaces: readonly WorkspacesWorkspace[] | undefined;
  readonly marks: ChatMarks;
  readonly selectedChatId: IdChat | undefined;
  readonly drafts: readonly ListDraft[];
  readonly activeDraftId: string | undefined;
  /** The folder the window works in: the open chat's, or the new chat's. */
  readonly openFolder: string | undefined;
  /** The server has older chats than `roots`. */
  readonly more: boolean;
  readonly loadMore: () => void;
  readonly renderChat: (chat: ChatsRow, showUpdated: boolean) => ReactElement;
  readonly renderDraft: (draft: ListDraft, selected: boolean) => ReactElement;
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

function useList(): ChatListContext {
  const list = use(ChatListContext);
  if (list === undefined) throw new Error("Chat lists render inside the sidebar.");
  return list;
}

export function useChatListContext(): ChatListContext {
  return useList();
}

function useRailWorkspaces(): readonly RailWorkspace[] | undefined {
  const workspaces = useList().workspaces;

  return workspaces?.map((workspace) => ({ ...workspace, available: workspace.exists }));
}

export function useWorkspaceGroups(): readonly WorkspaceSessions[] | undefined {
  const { roots } = useList();
  const rail = useRailWorkspaces();

  return groupByWorkspace(roots, rail ?? []);
}

export function useListedGroups(): readonly WorkspaceSessions[] | undefined {
  return useWorkspaceGroups();
}

export function useOpenWorkspaceId(): IdWorkspace | null {
  const { openFolder } = useList();
  const rail = useRailWorkspaces();

  return findWorkspace(openFolder, rail ?? [])?.id ?? null;
}

export function useFolderEntries(): readonly FolderEntry[] {
  const rail = useRailWorkspaces();
  const groups = useListedGroups();
  const homeVisible = usePersisted(preferences.homeVisible);
  const view = usePersisted(preferences.sidebarView);
  const { marks } = useList();
  const now = useNowMinute();
  const homeSessions = groups === undefined ? undefined : localSessions(groups, null);

  const homeListed =
    homeVisible &&
    homeSessions !== undefined &&
    folderView(homeSessions, view, now, marks).some((group) => group.sessions.length > 0);

  return [
    ...(homeListed ? [{ kind: "home" } as const] : []),
    ...(rail ?? []).map((workspace) => ({ kind: "workspace", ...workspace }) as const),
  ];
}

export function useListedChats(): readonly ListedChat[] | undefined {
  const groups = useListedGroups();
  const view = usePersisted(preferences.sidebarView);
  const { marks } = useList();
  const now = useNowMinute();

  return groups === undefined ? undefined : listChats({ groups, view, now, chats: marks });
}

export function useFlatList(): boolean {
  const grouping = usePersisted(preferences.sidebarView).grouping;

  return grouping === "none" || grouping === "inbox";
}

export function useShowDrafts(): boolean {
  const view = usePersisted(preferences.sidebarView);

  return (
    !view.archived &&
    (view.statuses.length === 0 || view.statuses.includes("draft")) &&
    (view.environments.length === 0 || view.environments.includes("local"))
  );
}

export function useSelectedChatId(): IdChat | undefined {
  return useList().selectedChatId;
}

export function usePaneChat(): ChatsRow | undefined {
  const { roots, selectedChatId } = useList();

  if (selectedChatId === undefined) return undefined;

  return roots.find((session) => session.id === selectedChatId);
}

export function useShelfHold(): ShelfHold | undefined {
  const { roots, marks, activeDraftId } = useList();
  const paneChat = usePaneChat();
  const [hold, setHold] = useState<ShelfHold | undefined>();
  const [listedWhenBlank, setListedWhenBlank] = useState<ReadonlySet<IdChat>>();

  if (activeDraftId !== undefined && listedWhenBlank === undefined) {
    setListedWhenBlank(new Set(roots.map((session) => session.id)));
  }

  if (hold?.sessionId !== paneChat?.id) {
    setHold(
      paneChat === undefined
        ? undefined
        : {
            sessionId: paneChat.id,
            shelf:
              listedWhenBlank?.has(paneChat.id) === false
                ? "inbox"
                : deriveShelf(paneChat, marks, undefined),
          },
    );

    if (paneChat !== undefined) setListedWhenBlank(undefined);
  }

  return hold;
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
  const { more, loadMore } = useList();
  const asking = wants && more;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Asks the server for older rows after the list renders short.
  useEffect(() => {
    if (asking) loadMore();
  });
}

export function useDrafts(): OpenDrafts {
  const { drafts, activeDraftId } = useList();

  return { drafts, activeDraftId };
}

export type { SessionPlace };
