import type { SessionId, SessionInfo, WorkspaceId } from "@nyte-ai/sdk";
import { useState, useSyncExternalStore } from "react";
import { useChats } from "../chats/index.ts";
import { coordinatedProject, findProject, useProjects } from "../data/projects.ts";
import { useHostState } from "../data/host.ts";
import { useRootRows } from "../data/session-rows.ts";
import { groupByWorkspace, localSessions } from "../data/session-list.ts";
import type { WorkspaceSessions } from "../data/session-list.ts";
import { useHomeWorkspace, useWorkspaces } from "../data/workspaces.ts";
import type { RailWorkspace } from "../data/workspaces.ts";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { usePaneLayout, usePaneViewStateStore } from "../panes/pane-context.tsx";
import { activeSelection, sameSelection } from "../panes/pane-layout.ts";
import type { ChatDraft } from "../panes/session-view-state.ts";
import { preferences, useSetting } from "../preferences/index.ts";
import { useStagePage } from "../tabs/shell-state.ts";
import { unreadOnHost, useChatWindow } from "../window/index.ts";
import {
  deriveShelf,
  folderView,
  listChats,
  neighbourChats,
  sessionsForView,
} from "./session-view.ts";
import type { ListedChat, ShelfHold } from "./session-view.ts";

export interface ListReveal {
  readonly revealed: (key: string) => number;
  readonly reveal: (key: string, count: number, listId: string, visibleCount: number) => void;
}

export type FolderEntry =
  | { readonly kind: "home" }
  | ({ readonly kind: "workspace" } & RailWorkspace);

interface OpenDrafts {
  readonly drafts: readonly ChatDraft[];
  readonly activeDraftId: string | undefined;
}

function useRailWorkspaces(): readonly RailWorkspace[] | undefined {
  const home = useHomeWorkspace();
  const workspaces = useWorkspaces();

  if (home === undefined) return undefined;

  return (workspaces.data ?? []).filter((workspace) => workspace.id !== home);
}

export function useWorkspaceGroups(): readonly WorkspaceSessions[] | undefined {
  const roots = useRootRows();
  const rail = useRailWorkspaces();

  return roots === undefined || rail === undefined ? undefined : groupByWorkspace(roots, rail);
}

export function useListedGroups(): readonly WorkspaceSessions[] | undefined {
  const groups = useWorkspaceGroups();
  const projectsShown = useSetting(preferences.projects);
  const liveProjects = useProjects();

  if (groups === undefined || !projectsShown) return groups;

  const listed = (session: SessionInfo): boolean => {
    const project = coordinatedProject(session);

    if (project === undefined) return true;

    return (
      !liveProjects.some((candidate) => candidate.id === project) &&
      findProject(project) !== undefined
    );
  };

  return groups.map((group) => ({ ...group, sessions: group.sessions.filter(listed) }));
}

export function useOpenWorkspaceId(): WorkspaceId | null {
  const open = useHostState().data.workspace;
  const home = useHomeWorkspace();

  return open === undefined || open.id === home ? null : open.id;
}

export function useFolderEntries(): readonly FolderEntry[] {
  const rail = useRailWorkspaces();
  const groups = useListedGroups();
  const homeVisible = useSetting(preferences.homeVisible);
  const view = useSetting(preferences.sidebarView);
  const chats = useChats((directory) => directory);
  const unread = useChatWindow((snapshot) => snapshot.unread);
  const now = useNowMinute();
  const homeSessions = groups === undefined ? undefined : localSessions(groups, null);

  const homeListed =
    homeVisible &&
    homeSessions !== undefined &&
    folderView(homeSessions, view, now, chats, unread).some((group) => group.sessions.length > 0);

  return [
    ...(homeListed ? [{ kind: "home" } as const] : []),
    ...(rail ?? [])
      .filter((workspace) => workspace.worktree === null)
      .toSorted((left, right) => left.name.localeCompare(right.name))
      .map((workspace) => ({ kind: "workspace", ...workspace }) as const),
  ];
}

export function useListedChats(): readonly ListedChat[] | undefined {
  const groups = useListedGroups();
  const view = useSetting(preferences.sidebarView);
  const chats = useChats((directory) => directory);
  const unread = useChatWindow((snapshot) => snapshot.unread);
  const now = useNowMinute();

  return groups === undefined ? undefined : listChats({ groups, view, now, chats, unread });
}

export function useFlatList(): boolean {
  const grouping = useSetting(preferences.sidebarView).grouping;

  return grouping === "none" || grouping === "inbox";
}

export function useShowDrafts(): boolean {
  const view = useSetting(preferences.sidebarView);

  return (
    !view.archived &&
    (view.statuses.length === 0 || view.statuses.includes("draft")) &&
    (view.environments.length === 0 || view.environments.includes("local"))
  );
}

export function usePaneChatId(): SessionId | undefined {
  const selection = usePaneLayout(activeSelection, sameSelection);

  return selection.kind === "session" ? selection.sessionId : undefined;
}

export function useSelectedChatId(): SessionId | undefined {
  const paneChatId = usePaneChatId();
  const page = useStagePage();

  return page === undefined ? paneChatId : undefined;
}

export function usePaneChat(): SessionInfo | undefined {
  const paneChatId = usePaneChatId();
  const groups = useWorkspaceGroups();

  if (paneChatId === undefined) return undefined;

  return groups?.flatMap((group) => group.sessions).find((session) => session.id === paneChatId);
}

export function useShelfHold(): ShelfHold | undefined {
  const selection = usePaneLayout(activeSelection, sameSelection);
  const groups = useWorkspaceGroups();
  const paneChat = usePaneChat();
  const chats = useChats((directory) => directory);
  const [hold, setHold] = useState<ShelfHold | undefined>();
  const [listedWhenBlank, setListedWhenBlank] = useState<ReadonlySet<SessionId>>();

  if (selection.kind === "blank" && listedWhenBlank === undefined && groups) {
    setListedWhenBlank(
      new Set(groups.flatMap((group) => group.sessions.map((session) => session.id))),
    );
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
                : deriveShelf(paneChat, chats, unreadOnHost(chats), undefined),
          },
    );

    if (paneChat !== undefined) setListedWhenBlank(undefined);
  }

  return hold;
}

export function useNeighbourChats(): readonly SessionId[] {
  const selectedChatId = useSelectedChatId();
  const paneChat = usePaneChat();
  const flat = useFlatList();
  const listed = useListedChats();
  const groups = useWorkspaceGroups();
  const view = useSetting(preferences.sidebarView);
  const chats = useChats((directory) => directory);
  const unread = useChatWindow((snapshot) => snapshot.unread);
  const now = useNowMinute();

  if (selectedChatId === undefined) return [];

  if (flat) {
    return neighbourChats(
      (listed ?? []).map(({ session }) => session),
      selectedChatId,
    );
  }

  const workspace =
    paneChat === undefined
      ? undefined
      : groups?.find((group) => group.sessions.some((session) => session.id === paneChat.id));

  const sessions =
    (workspace &&
      localSessions(groups ?? [], workspace.workspacePath === null ? null : workspace.workspace)) ??
    [];

  return neighbourChats(
    sessionsForView(sessions, view, "local", now, chats, unread).flatMap((group) => group.sessions),
    selectedChatId,
  );
}

export function useListReveal(): ListReveal {
  const revealed = useSetting(preferences.sidebarRevealed);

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

export function useDrafts(): OpenDrafts {
  const store = usePaneViewStateStore();
  const drafts = useSyncExternalStore(store.subscribe, store.listedDrafts, store.listedDrafts);
  const pane = usePaneLayout((layout) => layout.focus[0]);
  const blank = usePaneLayout((layout) => activeSelection(layout).kind === "blank");
  const page = useStagePage();
  const readBlankId = (): string => store.readBlank(pane).id;
  const blankId = useSyncExternalStore(store.subscribe, readBlankId, readBlankId);

  return {
    drafts,
    activeDraftId: page === undefined && blank ? blankId : undefined,
  };
}
