import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  ActivityRecord,
  ChatsRow,
  IdChat,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { Loader } from "@nyte-ai/ui/loader";
import { toast } from "@nyte-ai/ui/toast";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import {
  useActivityFeed,
  useArchivedChats,
  useChatsFeed,
  useConnectionState,
  useModelsFeed,
  useSettingsFeed,
  useWatchLimit,
  useWorkspacesFeed,
} from "@nyte-ai/sdk/react";
import type { ComposerFocus } from "./composer/composer.tsx";
import { composerDrafts, draftHasContent, useListedDrafts } from "./composer/drafts.ts";
import { CustomizeSurface } from "./customize/customize.tsx";
import { chatsWithJobs, toModelCatalog as toDesktopCatalog } from "@nyte-ai/sdk/view";
import { ManageProviders } from "./models/picker.tsx";
import { SettingsNavigation } from "./settings/navigation.tsx";
import { useFooterIdentity } from "./sidebar/footer-identity.ts";
import { placeSettings } from "./settings/placement.ts";
import { firstSettingsSection } from "./settings/sections.ts";
import type { OpenSection } from "./settings/sections.ts";
import { SettingsSurface } from "./settings/surface.tsx";
import { getShellBridge } from "./lib/shell-bridge.ts";
import type { ShellMenuCommand } from "./lib/shell-bridge.ts";
import { ChatScreen } from "./screens/chat-screen.tsx";
import { NewChatScreen } from "./screens/new-chat-screen.tsx";
import type { ShellAppInfo } from "../shared/bridge-contract.ts";
import { ShellLayout, SIDEBAR_DEFAULT_WIDTH } from "./shell/layout.tsx";
import { NeedsYou } from "./shell/needs-you.tsx";
import { useAttention } from "./shell/use-attention.ts";
import { SidebarLayers } from "./shell/sidebar-layers.tsx";
import { useWorkbenchViewState } from "./workbench/store.ts";
import { WorkbenchTabStrip } from "./workbench/workbench-tab-strip.tsx";
import { WorkbenchToggle } from "./workbench/workbench-toggle.tsx";
import { BrowserWindow } from "./browser/browser-window.tsx";
import { readStoredTabs, windowTabsStore } from "./shell/stored-tabs.ts";
import { activeWindowTab, buildTabItems, initialWindowTabs } from "./shell/tab-state.ts";
import type { OpenTabIntent, TabAction, WindowTabsState } from "./shell/tab-state.ts";
import { useWindowCommands } from "./shell/use-window-commands.ts";
import { ChatSearch } from "./sidebar/chat-search.tsx";
import { Sidebar } from "./sidebar/sidebar.tsx";
import type { SidebarDraft } from "./sidebar/sidebar.tsx";
import { preferences as sidebarPreferences, useSetting } from "./sidebar/sidebar-view.ts";

const styles = create({
  banner: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s3,
    flexShrink: 0,
    paddingBlock: space.s2,
    color: role.contentPrimary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
  },
  screen: { display: "contents" },
  screenBehindSettings: { display: "none" },
});

const TAB_SHOWING_ACTIONS: ReadonlySet<TabAction["kind"]> = new Set([
  "open",
  "new-tab",
  "reopen-tab",
  "activate-tab",
  "activate-index",
  "cycle-tab",
]);

const fire = (work: Promise<unknown>): void => {
  void work.catch(() => undefined);
};

const nextTabId = (): string => `tab_${crypto.randomUUID()}`;

function setWindowTitle(title: string | undefined): void {
  const label = title?.trim();
  getShellBridge().setWindowTitle(
    label !== undefined && label.length > 0 ? `${label} — Nyte` : "Nyte",
  );
}

async function stepZoom(delta: number): Promise<void> {
  const bridge = getShellBridge();
  const next = Math.min(2, Math.max(0.5, Math.round(((await bridge.getZoom()) + delta) * 10) / 10));
  await bridge.setZoom(next);
}

function combinedChats(
  recent: readonly ChatsRow[],
  pinned: readonly ChatsRow[] | undefined,
): readonly ChatsRow[] {
  if (pinned === undefined || pinned.length === 0) return recent;
  const byId = new Map<IdChat, ChatsRow>();
  for (const row of pinned) byId.set(row.id, row);
  for (const row of recent) {
    if (!byId.has(row.id)) byId.set(row.id, row);
  }
  return [...byId.values()];
}

function summarizeBlockedActivities(records: readonly ActivityRecord[]): {
  readonly blockedChatIds: ReadonlySet<IdChat>;
  readonly askByChatId: ReadonlyMap<IdChat, string>;
} {
  const blockedChatIds = new Set<IdChat>();
  const askByChatId = new Map<IdChat, string>();

  for (const record of records) {
    if (record.state !== "blocked" || record.chat === undefined) continue;
    blockedChatIds.add(record.chat);
    const label = record.title ?? record.msg;
    if (label !== undefined && label.length > 0 && !askByChatId.has(record.chat)) {
      askByChatId.set(record.chat, label);
    }
  }

  return { blockedChatIds, askByChatId };
}

export interface AppProps {
  readonly connection: Connection;
  readonly initialChatId?: IdChat;
  readonly initialTabPreview?: boolean;
  readonly initialSidebarOpen?: boolean;
  readonly initialSearchOpen?: boolean;
  /** Restore the window's tabs from the last launch and keep them for the next. */
  readonly savedTabs?: boolean;
}

function startingTabs(initialChatId: IdChat | undefined, preview: boolean): WindowTabsState {
  const base = initialWindowTabs("tab-initial", initialChatId);
  if (!preview || initialChatId === undefined) return base;
  return { ...base, tabs: base.tabs.map((tab) => ({ ...tab, preview: true })) };
}

function keepTabDrafts(state: WindowTabsState): void {
  composerDrafts.keepTabs(
    new Set([...state.tabs, ...state.closed.map((closed) => closed.tab)].map((tab) => tab.id)),
  );
}

export function App({
  connection,
  initialChatId,
  initialTabPreview = false,
  initialSidebarOpen = true,
  initialSearchOpen = false,
  savedTabs = false,
}: AppProps): ReactElement {
  const [tabsStore] = useState(() => {
    const initial =
      (savedTabs ? readStoredTabs() : undefined) ?? startingTabs(initialChatId, initialTabPreview);
    if (savedTabs) keepTabDrafts(initial);
    return windowTabsStore(initial, nextTabId, {
      area: savedTabs ? window.localStorage : undefined,
      drafted: (tabId) => draftHasContent(composerDrafts.get(`tab:${tabId}`)),
      onChange: keepTabDrafts,
    });
  });
  const tabs = useSyncExternalStore(tabsStore.subscribe, tabsStore.getSnapshot);
  const listedDrafts = useListedDrafts();
  const [sidebarOpen, setSidebarOpen] = useState(initialSidebarOpen);
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_DEFAULT_WIDTH);
  const [searchOpen, setSearchOpen] = useState(initialSearchOpen);
  const [draftFolder, setDraftFolder] = useState<string | undefined>();
  const [draftModel, setDraftModel] = useState<StoreModel | undefined>();
  const [draftThinking, setDraftThinking] = useState<StoreThinking | undefined>();
  const [aboutInfo, setAboutInfo] = useState<ShellAppInfo | undefined>();
  const [openedChildren, setOpenedChildren] = useState<
    ReadonlyMap<IdChat, { readonly parent: IdChat; readonly row: ChatsRow | undefined }>
  >(() => new Map());
  const [settings, setSettings] = useState<{
    readonly open: boolean;
    readonly section: OpenSection;
  }>(() => ({ open: false, section: firstSettingsSection() }));
  const composerRef = useRef<ComposerFocus>(null);

  const connectionState = useConnectionState(connection);
  const watchLimit = useWatchLimit();
  const chatsFeed = useChatsFeed(connection, watchLimit.limit);
  const activityFeed = useActivityFeed(connection);
  const modelsFeed = useModelsFeed(connection);
  const workspacesFeed = useWorkspacesFeed(connection);
  const settingsFeed = useSettingsFeed(connection);

  const chats =
    chatsFeed.status === "ready" ? combinedChats(chatsFeed.data.chats, chatsFeed.data.pinned) : [];
  const activityRecords = activityFeed.status === "ready" ? activityFeed.data.records : [];
  const modelsView = modelsFeed.status === "ready" ? modelsFeed.data : undefined;
  const workspaces = workspacesFeed.status === "ready" ? workspacesFeed.data.workspaces : [];
  const placedSettings = placeSettings(
    settingsFeed.status === "ready" ? settingsFeed.data.settings : [],
  );
  const pinnedChatIds = new Set(chats.filter((row) => row.pinned === true).map((row) => row.id));
  const archivedChats = useArchivedChats(
    connection,
    useSetting(sidebarPreferences.sidebarView).archived,
    chats.flatMap((row) => (row.parent === undefined ? [row.id] : [])).join(" "),
  );
  const blocked = summarizeBlockedActivities(activityRecords);
  const jobChatIds = chatsWithJobs(activityRecords);

  const activeTab = activeWindowTab(tabs);
  const selectedChatId = activeTab.place.kind === "chat" ? activeTab.place.chatId : undefined;
  const activeDraftId = activeTab.place.kind === "blank" ? activeTab.id : undefined;
  const activeChat =
    selectedChatId === undefined
      ? undefined
      : (chats.find((row) => row.id === selectedChatId) ?? openedChildren.get(selectedChatId)?.row);
  const parentChatId =
    selectedChatId === undefined
      ? undefined
      : (openedChildren.get(selectedChatId)?.parent ?? activeChat?.parent);

  const mac = getShellBridge().platform === "darwin";
  const identity = useFooterIdentity(connection, workspaces.find((folder) => folder.git)?.path);

  const dispatchTabs = (action: TabAction): void => {
    if (TAB_SHOWING_ACTIONS.has(action.kind)) {
      setSettings((current) => ({ ...current, open: false }));
    }
    tabsStore.dispatch(action);
  };

  const openSettings = (section?: OpenSection): void => {
    setSettings((current) => ({ open: true, section: section ?? current.section }));
  };

  const closeSettings = (): void => {
    setSettings((current) => ({ ...current, open: false }));
  };

  const openCustomize = (): void => {
    const folder =
      activeTab.place.kind === "chat"
        ? activeChat?.folder
        : activeTab.place.kind === "blank"
          ? draftFolder
          : undefined;
    dispatchTabs({
      kind: "open",
      place: { kind: "customize", section: undefined, folder },
      intent: "permanent",
    });
  };

  const activeTitle = activeChat?.title;
  const workbenchView = useWorkbenchViewState(activeChat?.folder ?? "");
  const workbenchOpen = workbenchView.expanded && workbenchView.tabs.length > 0;
  // oxlint-disable-next-line nyte-code/no-direct-effect -- The window title is an OS surface outside React.
  useEffect(() => setWindowTitle(activeTitle), [activeTitle]);

  const openChat = (chatId: IdChat, intent: OpenTabIntent = "preview"): void => {
    dispatchTabs({ kind: "open", place: { kind: "chat", chatId }, intent });
  };

  const attention = useAttention({
    rows: chatsFeed.status === "ready" ? chats : undefined,
    records: activityFeed.status === "ready" ? activityFeed.data.records : undefined,
    settings: settingsFeed.status === "ready" ? settingsFeed.data.settings : undefined,
    looking: settings.open ? undefined : selectedChatId,
    onOpenChat: (chatId) => openChat(chatId, "permanent"),
  });

  const startNewChat = (): void => {
    dispatchTabs({ kind: "new-tab" });
    composerRef.current?.focus();
  };

  const pickFolder = async (): Promise<void> => {
    const picked = await getShellBridge().pickFolder(activeChat?.folder ?? draftFolder);
    if (picked === null || picked.length === 0) return;
    setDraftFolder(picked);
    fire(
      connection.call("workspaces.add", { id: `workspace_${crypto.randomUUID()}`, path: picked }),
    );
  };

  const runMenuCommand = (command: ShellMenuCommand): void => {
    const bridge = getShellBridge();
    switch (command) {
      case "about":
        fire(bridge.getAppInfo().then(setAboutInfo));
        break;
      case "new-chat":
        startNewChat();
        break;
      case "new-tab":
        dispatchTabs({ kind: "new-tab" });
        break;
      case "close-tab":
        tabsStore.dispatch((current) => ({
          kind: "close-tab",
          tabId: activeWindowTab(current).id,
        }));
        break;
      case "reopen-tab":
        dispatchTabs({ kind: "reopen-tab" });
        break;
      case "search":
        setSearchOpen((open) => !open);
        break;
      case "toggle-sidebar":
        setSidebarOpen((open) => !open);
        break;
      case "focus-composer":
        composerRef.current?.focus();
        break;
      case "zoom-in":
        fire(stepZoom(0.1));
        break;
      case "zoom-out":
        fire(stepZoom(-0.1));
        break;
      case "zoom-reset":
        fire(bridge.resetZoom());
        break;
      case "settings":
        setSettings((current) => ({ ...current, open: !current.open }));
        break;
    }
  };

  const openFolder = (folder: string): void => {
    startNewChat();
    setDraftFolder(folder);
    fire(
      connection.call("workspaces.add", { id: `workspace_${crypto.randomUUID()}`, path: folder }),
    );
  };

  useWindowCommands(
    { onMenuCommand: runMenuCommand, onTabAction: dispatchTabs, onOpenFolder: openFolder },
    mac,
  );

  const drafts: readonly SidebarDraft[] = tabs.tabs.flatMap((tab) => {
    if (tab.place.kind !== "blank") return [];
    const listed = listedDrafts.get(tab.id);
    return [
      { id: tab.id, title: listed?.title, updatedAt: listed?.updatedAt ?? tab.place.startedAt },
    ];
  });

  const tabItems = buildTabItems(
    tabs,
    [
      ...chats,
      ...[...openedChildren.values()].flatMap(({ row }) =>
        row === undefined || chats.some((chat) => chat.id === row.id) ? [] : [row],
      ),
    ],
    blocked.blockedChatIds,
  );

  const connectionBanner =
    connectionState.kind === "connecting" || connectionState.kind === "away" ? (
      <div role="status" {...props(styles.banner)}>
        <Loader />
        <span>Can&rsquo;t reach the host. Reconnecting&hellip;</span>
      </div>
    ) : undefined;

  return (
    <ManageProviders value={() => openSettings("providers")}>
      <ShellLayout
        sidebarOpen={sidebarOpen}
        sidebarWidth={sidebarWidth}
        onSidebarWidthChange={setSidebarWidth}
        onToggleSidebar={() => setSidebarOpen((open) => !open)}
        mac={mac}
        bell={
          <NeedsYou
            waiting={attention.waiting}
            urgent={attention.urgent}
            onDismissWaiting={attention.dismiss}
          />
        }
        workbenchToggle={
          activeChat?.folder === undefined || settings.open ? undefined : (
            <WorkbenchToggle folder={activeChat.folder} mac={mac} />
          )
        }
        workbenchTabs={
          activeChat?.folder === undefined || settings.open || !workbenchOpen ? undefined : (
            <WorkbenchTabStrip
              key={activeChat.folder}
              viewKey={activeChat.folder}
              chat={activeChat.id}
            />
          )
        }
        parentChatId={parentChatId}
        onOpenParent={(parent) => openChat(parent, "preview")}
        banner={connectionBanner}
        about={aboutInfo}
        onCloseAbout={() => setAboutInfo(undefined)}
        tabStrip={{
          tabs: tabItems,
          activeTabId: tabs.activeTabId,
          onActivate: (tabId) => dispatchTabs({ kind: "activate-tab", tabId }),
          onClose: (tabId) => dispatchTabs({ kind: "close-tab", tabId }),
          onKeep: (tabId) => dispatchTabs({ kind: "keep-tab", tabId }),
          onNewTab: () => dispatchTabs({ kind: "new-tab" }),
          onPinChat: (chatId, pinned) =>
            fire(connection.call("chats.update", { chat: chatId, pinned })),
          onRenameChat: (chatId, title) =>
            fire(connection.call("chats.update", { chat: chatId, title })),
          onForkChat: (chatId) => {
            const id: IdChat = `chat_${crypto.randomUUID()}`;

            fire(
              connection
                .call("chats.fork", { chat: chatId, id })
                .then(() => openChat(id, "permanent")),
            );
          },
        }}
        sidebar={
          <SidebarLayers
            settingsOpen={settings.open}
            settings={
              <SettingsNavigation
                section={settings.section}
                customPages={[...placedSettings.custom.keys()]}
                onSection={openSettings}
                onClose={closeSettings}
              />
            }
          >
            <Sidebar
              chats={chats}
              drafts={drafts}
              selectedChatId={selectedChatId}
              activeDraftId={activeDraftId}
              blockedChatIds={blocked.blockedChatIds}
              askByChatId={blocked.askByChatId}
              jobChatIds={jobChatIds}
              pinnedChatIds={pinnedChatIds}
              more={chatsFeed.status === "ready" && chatsFeed.data.more === true}
              onLoadMore={() => watchLimit.loadMore(chatsFeed)}
              archivedChats={archivedChats}
              workspaces={workspacesFeed.status === "ready" ? workspaces : undefined}
              openFolder={
                activeTab.place.kind === "blank" ? draftFolder : (activeChat?.folder ?? draftFolder)
              }
              mac={mac}
              settingsOpen={settings.open}
              customizeActive={activeTab.place.kind === "customize"}
              onNewChat={startNewChat}
              onOpenSearch={() => setSearchOpen(true)}
              onOpenCustomize={openCustomize}
              onOpenSettings={() => openSettings()}
              onOpenFolder={() => fire(pickFolder())}
              onNewChatInFolder={(folder) => {
                setDraftFolder(folder ?? undefined);
                startNewChat();
              }}
              onMarkRead={(chatIds) => {
                for (const chat of chatIds) fire(connection.call("chats.mark_read", { chat }));
              }}
              onRemoveWorkspace={async (workspace) =>
                (await connection.call("workspaces.remove", { workspace })).kind
              }
              onUpdateWorkspace={(workspace, change) =>
                void connection
                  .call("workspaces.update", { workspace, ...change })
                  .catch((cause: unknown) =>
                    toast.add({
                      type: "error",
                      title: "Couldn't change the folder.",
                      description: cause instanceof Error ? cause.message : String(cause),
                    }),
                  )
              }
              onSelectChat={(chatId, intent) => openChat(chatId, intent)}
              onSelectDraft={(draftId) => dispatchTabs({ kind: "activate-tab", tabId: draftId })}
              onDeleteDraft={(draftId) => {
                composerDrafts.forget(`tab:${draftId}`);
                dispatchTabs({ kind: "close-tab", tabId: draftId });
              }}
              onPinChat={(chatId, pinned) =>
                fire(connection.call("chats.update", { chat: chatId, pinned }))
              }
              onArchiveChat={(chatId, archived) =>
                fire(
                  connection.call("chats.archive", { chat: chatId, archived }).then(() => {
                    if (archived) dispatchTabs({ kind: "close-chats", chatIds: new Set([chatId]) });
                  }),
                )
              }
              onDeleteChat={(chatId) => {
                composerDrafts.forget(`chat:${chatId}`);
                dispatchTabs({ kind: "close-chats", chatIds: new Set([chatId]) });
                void connection.call("chats.delete", { chat: chatId }).catch((cause: unknown) =>
                  toast.add({
                    type: "error",
                    title: "Couldn't delete the chat.",
                    description: cause instanceof Error ? cause.message : String(cause),
                  }),
                );
              }}
              onRenameChat={(chatId, title) =>
                fire(connection.call("chats.update", { chat: chatId, title }))
              }
              onCheckForUpdates={() => fire(getShellBridge().checkForUpdates())}
              onOpenExternal={(url) => fire(getShellBridge().openExternal(url))}
              account={identity.account}
              machineName={identity.machineName}
            />
          </SidebarLayers>
        }
      >
        {settings.open && (
          <SettingsSurface
            connection={connection}
            section={settings.section}
            placed={placedSettings}
            catalog={modelsView === undefined ? undefined : toDesktopCatalog(modelsView)}
            catalogError={modelsFeed.status === "error" ? modelsFeed.message : undefined}
            modelsView={modelsView}
            workspaces={workspaces}
            onClose={closeSettings}
          />
        )}
        <div {...props(settings.open ? styles.screenBehindSettings : styles.screen)}>
          {activeTab.place.kind === "customize" ? (
            <CustomizeSurface
              connection={connection}
              section={activeTab.place.section}
              folder={activeTab.place.folder}
              onSection={(section) =>
                dispatchTabs({
                  kind: "open",
                  place: { kind: "customize", section, folder: undefined },
                  intent: "permanent",
                })
              }
            />
          ) : selectedChatId === undefined ? (
            <NewChatScreen
              key={activeTab.id}
              draftId={activeTab.id}
              connection={connection}
              folder={draftFolder}
              workspaces={workspaces}
              modelsView={modelsView}
              model={draftModel}
              thinking={draftThinking}
              disabled={connectionState.kind !== "open"}
              inputRef={composerRef}
              onSelectFolder={setDraftFolder}
              onPickFolder={() => fire(pickFolder())}
              onSelectModel={(model, thinking) => {
                setDraftModel(model);
                setDraftThinking(thinking);
                fire(connection.call("models.set_default", { model, thinking }));
              }}
              onDraftModel={(model, thinking) => {
                setDraftModel(model);
                setDraftThinking(thinking);
              }}
              onCreatedChat={(chatId) => openChat(chatId, "here")}
            />
          ) : (
            <ChatScreen
              key={selectedChatId}
              connection={connection}
              chatId={selectedChatId}
              fallbackFolder={activeChat?.folder ?? draftFolder}
              modelsView={modelsView}
              activityRecords={activityRecords}
              chats={chats}
              onOpenChat={(child, parent, row, intent) => {
                setOpenedChildren((current) => new Map(current).set(child, { parent, row }));
                openChat(child, intent ?? "permanent");
              }}
              disabled={connectionState.kind !== "open"}
              inputRef={composerRef}
              onMarkRead={(chatId) => {
                const row = chats.find((item) => item.id === chatId);
                if (row?.unread === true) {
                  fire(
                    connection.call("chats.mark_read", { chat: chatId, sequence: row.sequence }),
                  );
                }
              }}
            />
          )}
        </div>
      </ShellLayout>
      <BrowserWindow
        connection={connection}
        chats={[
          ...chats,
          ...[...openedChildren.values()].flatMap(({ row }) => (row === undefined ? [] : [row])),
        ]}
      />
      <ChatSearch
        open={searchOpen}
        onOpenChange={setSearchOpen}
        chats={chats}
        blockedChatIds={blocked.blockedChatIds}
        mac={mac}
        onSelectChat={(chatId) => openChat(chatId, "permanent")}
        onNewChat={startNewChat}
        onOpenFolder={() => fire(pickFolder())}
      />
    </ManageProviders>
  );
}
