import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { Icon } from "@nyte-ai/ui/icon";
import { Kbd } from "@nyte-ai/ui/kbd";
import { Row } from "@nyte-ai/ui/row";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { ChatCardGroup } from "../components/chat-card.tsx";
import type { WorkspaceRow } from "../feeds/types.ts";
import { markPerf } from "../lib/perf.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { chatListStyles as styles } from "./chat-list.stylex.ts";
import { ChatsSection } from "./chats-section.tsx";
import { ChatListContext, useRequiredChatListContext } from "./context.ts";
import type {
  ChatListContextValue,
  ListReveal,
  OpenIntent,
  RemoveWorkspaceOutcome,
  SidebarDraftItem,
} from "./context.ts";
import { OlderChats, PinnedSection } from "./lists.tsx";
import { moveListFocus } from "./navigation.ts";
import { SearchPalette } from "./search-palette.tsx";
import type { PaletteAction } from "./search-palette.tsx";
import {
  deriveShelf,
  folderEntries,
  groupChatsByWorkspace,
  listChats,
  normalizeFolderPath,
  readStoredFoldedWorkspaces,
  readStoredHomeVisible,
  readStoredSidebarView,
  writeStoredFoldedWorkspaces,
  writeStoredHomeVisible,
  writeStoredSidebarView,
} from "./session-view.ts";
import type { ChatViewContext, SessionViewSettings, ShelfHold } from "./session-view.ts";

export interface ChatListProps {
  readonly chats: readonly ChatsRow[];
  readonly archivedChats?: readonly ChatsRow[];
  readonly onLoadOlder?: () => void;
  readonly onLoadArchived?: () => void;
  readonly workspaces?: readonly WorkspaceRow[];
  readonly drafts?: readonly SidebarDraftItem[];
  readonly activeDraftId?: string;
  readonly selectedChatId?: IdChat;
  readonly blockedChatIds?: ReadonlySet<IdChat>;
  readonly pinnedChatIds?: ReadonlySet<IdChat>;
  readonly askByChatId?: ReadonlyMap<IdChat, string>;
  readonly createdAtByChatId?: ReadonlyMap<IdChat, number>;
  readonly loading?: boolean;
  readonly unreachableNotice?: string;
  readonly openWorkspacePath?: string | null;
  readonly homePath?: string;
  readonly view?: SessionViewSettings;
  readonly onViewChange?: (next: SessionViewSettings) => void;
  readonly homeVisible?: boolean;
  readonly onHomeVisibleChange?: (visible: boolean) => void;
  readonly foldedWorkspaces?: readonly (string | null)[];
  readonly onFoldedWorkspacesChange?: (next: readonly (string | null)[]) => void;
  readonly searchOpen?: boolean;
  readonly onSearchOpenChange?: (open: boolean) => void;
  readonly searchResults?: readonly ChatsRow[];
  readonly searchLoading?: boolean;
  readonly onSearchQueryChange?: (query: string) => void;
  readonly paletteActions?: readonly PaletteAction[];
  readonly customizeActive?: boolean;
  readonly mac?: boolean;
  readonly strip?: boolean;
  readonly draggable?: boolean;
  readonly onSelectChat: (chatId: IdChat, intent: OpenIntent) => void;
  readonly onSelectDraft?: (draftId: string) => void;
  readonly onDeleteDraft?: (draftId: string) => void;
  readonly onNewChat: (options?: { readonly folder?: string | null }) => void;
  readonly onOpenCustomize?: () => void;
  readonly onOpenSettings?: (section?: string) => void;
  readonly onOpenFolder?: () => void;
  readonly onOpenHome?: () => void;
  readonly onReloadWindow?: () => void;
  readonly onToggleSideChat?: () => void;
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

const EMPTY_WORKSPACES: readonly WorkspaceRow[] = [];
const EMPTY_DRAFTS: readonly SidebarDraftItem[] = [];

function ChatListPaintedMarker(): null {
  useMountEffect(() => {
    const frame = requestAnimationFrame(() => {
      markPerf("nyte:chat-list-painted");
      markPerf("nyte:chats-painted");
    });

    return () => cancelAnimationFrame(frame);
  });

  return null;
}

function mergeChats(
  chats: readonly ChatsRow[],
  archivedChats: readonly ChatsRow[] | undefined,
): readonly ChatsRow[] {
  if (archivedChats === undefined || archivedChats.length === 0) return chats;
  const seen = new Set(chats.map((chat) => chat.id));
  const merged = [...chats];
  for (const row of archivedChats) {
    if (!seen.has(row.id)) merged.push(row);
  }

  return merged;
}

export function ChatList({
  chats,
  archivedChats,
  onLoadOlder,
  onLoadArchived,
  workspaces = EMPTY_WORKSPACES,
  drafts = EMPTY_DRAFTS,
  activeDraftId,
  selectedChatId,
  blockedChatIds,
  pinnedChatIds,
  askByChatId,
  createdAtByChatId,
  loading = false,
  unreachableNotice,
  openWorkspacePath,
  homePath,
  view: controlledView,
  onViewChange,
  homeVisible: controlledHomeVisible,
  onHomeVisibleChange,
  foldedWorkspaces: controlledFolded,
  onFoldedWorkspacesChange,
  searchOpen: controlledSearchOpen,
  onSearchOpenChange,
  searchResults,
  searchLoading,
  onSearchQueryChange,
  paletteActions,
  customizeActive = false,
  mac: macProp,
  strip = false,
  draggable = true,
  onSelectChat,
  onSelectDraft,
  onDeleteDraft,
  onNewChat,
  onOpenCustomize,
  onOpenSettings,
  onOpenFolder,
  onOpenHome,
  onReloadWindow,
  onToggleSideChat,
  onRenameChat,
  onArchiveChat,
  onArchiveChats,
  onDeleteChat,
  onForkChat,
  onMarkRead,
  onPinChat,
  onOpenBeside,
  onRemoveWorkspace,
  onWarmChat,
}: ChatListProps): ReactElement {
  const [uncontrolledView, setUncontrolledView] =
    useState<SessionViewSettings>(readStoredSidebarView);
  const [uncontrolledHomeVisible, setUncontrolledHomeVisible] =
    useState<boolean>(readStoredHomeVisible);
  const [uncontrolledFolded, setUncontrolledFolded] = useState<readonly (string | null)[]>(
    readStoredFoldedWorkspaces,
  );
  const [uncontrolledSearchOpen, setUncontrolledSearchOpen] = useState(false);
  const [revealedCounts, setRevealedCounts] = useState<Readonly<Record<string, number>>>({});
  const [hold, setHold] = useState<ShelfHold | undefined>();
  const [listedWhenBlank, setListedWhenBlank] = useState<ReadonlySet<IdChat> | undefined>();

  const view = controlledView ?? uncontrolledView;
  const homeVisible = controlledHomeVisible ?? uncontrolledHomeVisible;
  const folded = controlledFolded ?? uncontrolledFolded;
  const searchOpen = controlledSearchOpen ?? uncontrolledSearchOpen;

  const setView = (next: SessionViewSettings): void => {
    if (onViewChange !== undefined) {
      onViewChange(next);
    } else {
      setUncontrolledView(next);
      writeStoredSidebarView(next);
    }
  };

  const setHomeVisible = (visible: boolean): void => {
    if (onHomeVisibleChange !== undefined) {
      onHomeVisibleChange(visible);
    } else {
      setUncontrolledHomeVisible(visible);
      writeStoredHomeVisible(visible);
    }
  };

  const setFolded = (next: readonly (string | null)[]): void => {
    if (onFoldedWorkspacesChange !== undefined) {
      onFoldedWorkspacesChange(next);
    } else {
      setUncontrolledFolded(next);
      writeStoredFoldedWorkspaces(next);
    }
  };

  const setSearchOpen = (next: boolean): void => {
    if (onSearchOpenChange !== undefined) onSearchOpenChange(next);
    else setUncontrolledSearchOpen(next);
  };

  const now = useNowMinute();
  const mac = macProp ?? getShellBridge().platform === "darwin";

  const allChats = mergeChats(chats, archivedChats);
  const viewContext: ChatViewContext = {
    blockedChatIds,
    pinnedChatIds,
    createdAtByChatId,
  };

  const groups = loading ? undefined : groupChatsByWorkspace(allChats, workspaces, homePath);
  const listed =
    groups === undefined ? undefined : listChats({ groups, view, now, ctx: viewContext });
  const entries =
    groups === undefined
      ? []
      : folderEntries({
          workspaces,
          groups,
          homeVisible,
          homePath,
          view,
          now,
          ctx: viewContext,
        });

  const flat = view.grouping === "none" || view.grouping === "inbox";
  const showDrafts =
    !view.archived &&
    (view.statuses.length === 0 || view.statuses.includes("draft")) &&
    (view.environments.length === 0 || view.environments.includes("local"));

  const normalizedOpen = normalizeFolderPath(openWorkspacePath);
  const openWorkspaceId =
    normalizedOpen === null
      ? null
      : (workspaces.find((workspace) => normalizeFolderPath(workspace.path) === normalizedOpen)
          ?.id ?? null);

  const unavailableWorkspacePaths = new Set(
    workspaces.flatMap((workspace) => {
      if (workspace.exists) return [];
      const normalized = normalizeFolderPath(workspace.path);

      return normalized === null ? [] : [normalized];
    }),
  );

  const activeChat =
    selectedChatId === undefined
      ? undefined
      : allChats.find((candidate) => candidate.id === selectedChatId);

  if (selectedChatId === undefined && listedWhenBlank === undefined && groups !== undefined) {
    setListedWhenBlank(new Set(allChats.map((chat) => chat.id)));
  }

  if (hold?.chatId !== activeChat?.id) {
    setHold(
      activeChat === undefined
        ? undefined
        : {
            chatId: activeChat.id,
            shelf:
              listedWhenBlank?.has(activeChat.id) === false
                ? "inbox"
                : deriveShelf(activeChat, viewContext, undefined),
          },
    );
    if (activeChat !== undefined) setListedWhenBlank(undefined);
  }

  const reveal: ListReveal = {
    revealed: (key) => revealedCounts[key] ?? 0,
    reveal: (key, count, listId, visibleCount) => {
      setRevealedCounts((current) => ({ ...current, [key]: count }));
      window.requestAnimationFrame(() => {
        document
          .getElementById(listId)
          ?.querySelectorAll<HTMLElement>('[data-slot="row-primary"]')
          [visibleCount]?.focus();
      });
    },
  };

  const contextValue: ChatListContextValue = {
    chats: allChats,
    loadOlder: view.archived ? onLoadArchived : onLoadOlder,
    workspaces,
    unavailableWorkspacePaths,
    groups,
    listed,
    entries,
    drafts,
    activeDraftId,
    selectedChatId,
    openWorkspaceId,
    view,
    setView,
    homeVisible,
    setHomeVisible,
    folded,
    setFolded,
    flat,
    showDrafts,
    viewContext,
    askByChatId,
    hold,
    reveal,
    unreachableNotice,
    mac,
    strip,
    draggable,
    onSelectChat,
    onSelectDraft,
    onDeleteDraft,
    onNewChat,
    onOpenFolder,
    onRenameChat,
    onArchiveChat,
    onArchiveChats,
    onDeleteChat,
    onForkChat,
    onMarkRead,
    onPinChat,
    onOpenBeside,
    onRemoveWorkspace,
    onWarmChat,
  };

  return (
    <ChatListContext value={contextValue}>
      <ChatCardGroup placement="row">
        {!loading && <ChatListPaintedMarker />}
        <div {...props(styles.primaryActions)}>
          <NewChatRow paletteOpen={searchOpen} />
          <SearchRow
            open={searchOpen}
            onOpenChange={setSearchOpen}
            allChats={allChats}
            searchResults={searchResults}
            searchLoading={searchLoading}
            onQueryChange={onSearchQueryChange}
            paletteActions={paletteActions}
            home={openWorkspacePath !== undefined && openWorkspacePath !== null}
            onOpenSettings={onOpenSettings}
            onOpenCustomize={onOpenCustomize}
            onOpenHome={onOpenHome}
            onReloadWindow={onReloadWindow}
            onToggleSideChat={onToggleSideChat}
          />
          <CustomizeRow current={customizeActive} onOpenCustomize={onOpenCustomize} />
          <SettingsRow onOpenSettings={onOpenSettings} />
        </div>
        <div data-nyte-scrollport onKeyDown={moveListFocus} {...props(styles.scroll)}>
          <PinnedSection />
          <ChatsSection />
          {!flat && contextValue.loadOlder && <OlderChats onClick={contextValue.loadOlder} />}
        </div>
      </ChatCardGroup>
    </ChatListContext>
  );
}

function NewChatRow({ paletteOpen }: { readonly paletteOpen: boolean }): ReactElement {
  const { drafts, activeDraftId, showDrafts, flat, entries, openWorkspaceId, mac, onNewChat } =
    useRequiredChatListContext();

  const listsDrafts =
    showDrafts &&
    (flat ||
      entries.some((entry) => (entry.kind === "home" ? null : entry.id) === openWorkspaceId));

  const listed = listsDrafts && drafts.some((draft) => draft.id === activeDraftId);
  const current = activeDraftId !== undefined && !listed && !paletteOpen;

  return (
    <Row interactive selected={current} xstyle={styles.navRow}>
      <Row.Primary
        data-testid="new-chat-button"
        aria-current={current ? "page" : undefined}
        onClick={() => onNewChat()}
      >
        <Row.Leading xstyle={styles.navLeading}>
          <Icon name="new-chat" size="sm" />
        </Row.Leading>
        <Row.Label>New Chat</Row.Label>
        <span {...props(styles.shortcutSlot)}>
          <Kbd keys={mac ? ["⌘", "N"] : ["Ctrl", "N"]} />
        </span>
      </Row.Primary>
    </Row>
  );
}

function SearchRow({
  open,
  onOpenChange,
  allChats,
  searchResults,
  searchLoading,
  onQueryChange,
  paletteActions,
  home,
  onOpenSettings,
  onOpenCustomize,
  onOpenHome,
  onReloadWindow,
  onToggleSideChat,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly allChats: readonly ChatsRow[];
  readonly searchResults?: readonly ChatsRow[];
  readonly searchLoading?: boolean;
  readonly onQueryChange?: (query: string) => void;
  readonly paletteActions?: readonly PaletteAction[];
  readonly home: boolean;
  readonly onOpenSettings?: (section?: string) => void;
  readonly onOpenCustomize?: () => void;
  readonly onOpenHome?: () => void;
  readonly onReloadWindow?: () => void;
  readonly onToggleSideChat?: () => void;
}): ReactElement {
  const { listed, viewContext, mac, onSelectChat, onNewChat, onOpenFolder } =
    useRequiredChatListContext();

  return (
    <Row interactive xstyle={styles.navRow}>
      <SearchPalette
        open={open}
        recentChats={listed?.map(({ chat }) => chat)}
        allChats={allChats}
        searchResults={searchResults}
        searchLoading={searchLoading}
        blockedChatIds={viewContext.blockedChatIds}
        onQueryChange={onQueryChange}
        onOpenChange={onOpenChange}
        onOpenChat={(chatId) => onSelectChat(chatId, "permanent")}
        home={home}
        mac={mac}
        actions={paletteActions}
        onNewChat={() => onNewChat()}
        onOpenFolder={onOpenFolder}
        onOpenHome={onOpenHome}
        onOpenSettings={onOpenSettings}
        onOpenCustomize={onOpenCustomize}
        onReloadWindow={onReloadWindow}
        onToggleSideChat={onToggleSideChat}
        trigger={
          <Row.Primary>
            <Row.Leading xstyle={styles.navLeading}>
              <Icon name="search" size="sm" />
            </Row.Leading>
            <Row.Label>Search</Row.Label>
            <span {...props(styles.shortcutSlot)}>
              <Kbd keys={mac ? ["⌘", "K"] : ["Ctrl", "K"]} />
            </span>
          </Row.Primary>
        }
      />
    </Row>
  );
}

function CustomizeRow({
  current,
  onOpenCustomize,
}: {
  readonly current: boolean;
  readonly onOpenCustomize?: () => void;
}): ReactElement {
  return (
    <Row interactive selected={current} xstyle={styles.navRow}>
      <Row.Primary
        aria-haspopup="dialog"
        aria-current={current ? "page" : undefined}
        onClick={() => onOpenCustomize?.()}
      >
        <Row.Leading xstyle={styles.navLeading}>
          <Icon name="customize" size="sm" />
        </Row.Leading>
        <Row.Label>Customize</Row.Label>
      </Row.Primary>
    </Row>
  );
}

function SettingsRow({
  onOpenSettings,
}: {
  readonly onOpenSettings?: (section?: string) => void;
}): ReactElement {
  const { mac } = useRequiredChatListContext();

  return (
    <Row interactive xstyle={styles.navRow}>
      <Row.Primary
        data-sidebar-return
        aria-keyshortcuts={mac ? "Meta+," : "Control+,"}
        onClick={() => onOpenSettings?.()}
      >
        <Row.Leading xstyle={styles.navLeading}>
          <Icon name="settings" size="sm" />
        </Row.Leading>
        <Row.Label>Settings</Row.Label>
        <Icon name="chevron-right" size="sm" />
      </Row.Primary>
    </Row>
  );
}
