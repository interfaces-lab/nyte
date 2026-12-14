import type { Connection } from "@nyte-ai/sdk/connect";
import type { ActivityRecord, ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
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
import { useDraftFolder } from "./composer/draft-folder.ts";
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
import type { PaneLayoutHandle } from "./layout/pane-layout.tsx";
import { useChatStage } from "./screens/published-stage.ts";
import { ChatStage } from "./screens/chat-stage.tsx";
import { TrustDialogHost } from "./screens/folder-trust.tsx";
import { ChatDragGhost, chatLayoutMinWidth, ChatPanes } from "./shell/chat-panes.tsx";
import type { ShellAppInfo } from "../shared/bridge-contract.ts";
import { ConnectionBanner } from "./shell/connection-banner.tsx";
import { ShellLayout, useSidebarWidth } from "./shell/layout.tsx";
import { NeedsYou } from "./shell/needs-you.tsx";
import { useAttention } from "./shell/use-attention.ts";
import { SidebarLayers } from "./shell/sidebar-layers.tsx";
import { useWorkbenchViewState, workbench } from "./workbench/store.ts";
import { WorkbenchTabStrip } from "./workbench/workbench-tab-strip.tsx";
import { WorkbenchToggle } from "./workbench/workbench-toggle.tsx";
import { coversChat, useWorkbenchFrame } from "./workbench/workbench-frame.ts";
import { SplitChatButtons } from "./shell/split-chat-buttons.tsx";
import { BrowserWindow } from "./browser/browser-window.tsx";
import { createDeskStore } from "./shell/desk-store.ts";
import { forgetStoredTabs, readStoredTabs } from "./shell/stored-tabs.ts";
import {
  activeWindowTab,
  buildTabItems,
  listDraftPanes,
  tabFocus,
  tabPlace,
} from "./shell/tab-state.ts";
import type { OpenTabIntent, TabAction, WindowTabsState } from "./shell/tab-state.ts";
import {
  claimMainDesk,
  createWindowTabs,
  keepMainDesk,
  takeOpeningChat,
  windowDesk,
  windowUrl,
} from "./shell/window-tabs.ts";
import type { WindowTabsStore } from "./shell/window-tabs.ts";
import { useWindowCommands } from "./shell/use-window-commands.ts";
import { ChatSearch } from "./sidebar/chat-search.tsx";
import { Sidebar } from "./sidebar/sidebar.tsx";
import type { SidebarDraft } from "./sidebar/sidebar.tsx";
import { preferences as sidebarPreferences, useSetting } from "./sidebar/sidebar-view.ts";

const styles = create({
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

const nextDeskId = (): string => crypto.randomUUID();

const NO_TABS: WindowTabsState = { tabs: [], activeTabId: "", recent: [], closed: [] };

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

function WhenOpen({
  connection,
  children,
}: {
  readonly connection: Connection;
  readonly children: (open: boolean) => ReactElement;
}): ReactElement {
  return children(useConnectionState(connection, (state) => state.kind === "open"));
}

export interface AppProps {
  readonly connection: Connection;
  readonly initialSidebarOpen?: boolean;
  readonly initialSearchOpen?: boolean;
  /** The main window: it shows the desk every Mac's main window shares, and brings in the tabs it kept before desks. */
  readonly savedTabs?: boolean;
}

function keepTabDrafts(state: WindowTabsState): void {
  composerDrafts.keepTabs(
    new Set(
      listDraftPanes({ tabs: [...state.tabs, ...state.closed.map((closed) => closed.tab)] }).map(
        (pane) => pane.draft,
      ),
    ),
  );
}

function sessionArea(): Storage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

function localArea(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function openWindowTabs(connection: Connection, saved: boolean): WindowTabsStore {
  const local = localArea();
  const self = nextDeskId();
  const main =
    saved && claimMainDesk({ local, session: sessionArea(), window: self, now: Date.now() });

  if (main && local !== undefined) keepMainDesk(local, self);
  const desk = windowDesk(main, sessionArea(), nextDeskId);
  const strip = main ? readStoredTabs() : undefined;

  const opening =
    typeof window === "undefined" ? undefined : takeOpeningChat(window.location, window.history);

  return createWindowTabs({
    opening,
    openDesk: () =>
      createDeskStore({
        connection,
        desk: desk.id,
        label: desk.label,
        createId: nextDeskId,
        onRefused: (code) =>
          toast.add({
            type: "error",
            id: "desk-refused",
            title: "Couldn't change the tabs.",
            description: code,
          }),
      }),
    connect: (desk) => workbench.connect(desk),
    createId: nextDeskId,
    drafted: (draft) => draftHasContent(composerDrafts.get(`tab:${draft}`)),
    imported: strip === undefined ? undefined : { strip, forget: () => forgetStoredTabs() },
    onChange: keepTabDrafts,
  });
}

export function App({
  connection,
  initialSidebarOpen = true,
  initialSearchOpen = false,
  savedTabs = false,
}: AppProps): ReactElement {
  const [tabsStore] = useState(() => openWindowTabs(connection, savedTabs));
  const tabsSnapshot = useSyncExternalStore(tabsStore.subscribe, tabsStore.getSnapshot);
  const tabs = tabsSnapshot.status === "ready" ? tabsSnapshot.tabs : NO_TABS;
  const currentTabs = (): WindowTabsState => {
    const current = tabsStore.getSnapshot();

    return current.status === "ready" ? current.tabs : NO_TABS;
  };
  const listedDrafts = useListedDrafts();
  const [sidebarOpen, setSidebarOpen] = useState(initialSidebarOpen);
  const [sidebarWidth, setSidebarWidth] = useSidebarWidth();
  const [searchOpen, setSearchOpen] = useState(initialSearchOpen);
  const [draftFolder, setDraftFolder] = useDraftFolder();
  const [aboutInfo, setAboutInfo] = useState<ShellAppInfo | undefined>();
  const [openedChildren, setOpenedChildren] = useState<
    ReadonlyMap<IdChat, { readonly parent: IdChat; readonly row: ChatsRow | undefined }>
  >(() => new Map());
  const [settings, setSettings] = useState<{
    readonly open: boolean;
    readonly section: OpenSection;
  }>(() => ({ open: false, section: firstSettingsSection() }));
  const chatPanes = useRef<PaneLayoutHandle>(null);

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
  const activePlace = activeTab === undefined ? undefined : tabPlace(activeTab);
  const focusedPane = activeTab === undefined ? undefined : tabFocus(activeTab);
  const selectedChatId = activePlace?.kind === "chat" ? activePlace.chatId : undefined;
  const activeDraftId =
    focusedPane?.content.kind === "draft" ? focusedPane.content.draft : undefined;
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
      activePlace?.kind === "chat"
        ? activeChat?.folder
        : activePlace?.kind === "blank"
          ? draftFolder
          : undefined;
    dispatchTabs({
      kind: "open",
      place: { kind: "customize", section: undefined, folder },
      intent: "permanent",
    });
  };

  const activeTitle = activeChat?.title;
  const chatStage = useChatStage(selectedChatId);
  const workbenchFolder = chatStage?.folder ?? activeChat?.folder;
  const workbenchView = useWorkbenchViewState(workbenchFolder ?? "");
  const workbenchOpen = workbenchView.expanded;
  const workbenchCovers = coversChat(workbenchView, useWorkbenchFrame(workbenchFolder ?? ""));
  // oxlint-disable-next-line nyte-code/no-direct-effect -- The window title is an OS surface outside React.
  useEffect(() => setWindowTitle(activeTitle), [activeTitle]);

  const openChat = (chatId: IdChat, intent: OpenTabIntent = "preview"): void => {
    dispatchTabs({ kind: "open", place: { kind: "chat", chatId }, intent });
  };

  const openChild = (
    child: IdChat,
    parent: IdChat,
    row: ChatsRow | undefined,
    intent: "next-to-parent" | "permanent" = "permanent",
  ): void => {
    setOpenedChildren((current) => new Map(current).set(child, { parent, row }));
    openChat(child, intent);
  };

  const findRow = (chatId: IdChat): ChatsRow | undefined =>
    chats.find((row) => row.id === chatId) ?? openedChildren.get(chatId)?.row;

  const markRead = (chatId: IdChat): void => {
    const row = chats.find((item) => item.id === chatId);

    if (row?.unread === true) {
      fire(connection.call("chats.mark_read", { chat: chatId, sequence: row.sequence }));
    }
  };

  const chatLayout = activeTab?.view.kind === "chats" ? activeTab.view.layout : undefined;

  const attention = useAttention({
    rows: chatsFeed.status === "ready" ? chats : undefined,
    records: activityFeed.status === "ready" ? activityFeed.data.records : undefined,
    settings: settingsFeed.status === "ready" ? settingsFeed.data.settings : undefined,
    looking: settings.open ? undefined : selectedChatId,
    onOpenChat: (chatId) => openChat(chatId, "permanent"),
  });

  const focusComposer = (): void => {
    const tab = activeWindowTab(currentTabs());
    const pane = tab === undefined ? undefined : tabFocus(tab);

    if (pane !== undefined) chatPanes.current?.focusPane(pane.id);
  };

  const startNewChat = (): void => {
    dispatchTabs({ kind: "new-tab" });
    requestAnimationFrame(focusComposer);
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
          tabId: activeWindowTab(current)?.id ?? "",
        }));
        break;
      case "reopen-tab":
        dispatchTabs({ kind: "reopen-tab" });
        break;
      case "split-right":
        dispatchTabs({ kind: "split", edge: "end" });
        break;
      case "split-down":
        dispatchTabs({ kind: "split", edge: "bottom" });
        break;
      case "close-pane":
        tabsStore.dispatch((current) => {
          const tab = activeWindowTab(current);
          const pane = tab === undefined ? undefined : tabFocus(tab);

          return { kind: "close-pane", tabId: tab?.id ?? "", pane: pane?.id ?? "" };
        });
        break;
      case "search":
        setSearchOpen((open) => !open);
        break;
      case "toggle-sidebar":
        setSidebarOpen((open) => !open);
        break;
      case "focus-composer":
        focusComposer();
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

  const blankPanes = listDraftPanes(tabs);
  const drafts: readonly SidebarDraft[] = blankPanes.map((pane) => {
    const listed = listedDrafts.get(pane.draft);

    return { id: pane.draft, title: listed?.title, updatedAt: listed?.updatedAt ?? pane.startedAt };
  });

  const showDraft = (draft: string): void => {
    const found = blankPanes.find((pane) => pane.draft === draft);

    if (found === undefined) return;
    dispatchTabs({ kind: "activate-tab", tabId: found.tabId });
    dispatchTabs({ kind: "pane", tabId: found.tabId, action: { kind: "focus", pane: found.pane } });
  };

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
        splitChat={
          settings.open || chatLayout?.root.kind !== "pane" || workbenchCovers ? undefined : (
            <SplitChatButtons mac={mac} onSplit={(edge) => dispatchTabs({ kind: "split", edge })} />
          )
        }
        workbenchToggle={
          workbenchFolder === undefined || settings.open ? undefined : (
            <WorkbenchToggle folder={workbenchFolder} mac={mac} />
          )
        }
        workbenchTabs={
          workbenchFolder === undefined ||
          selectedChatId === undefined ||
          settings.open ||
          !workbenchOpen ? undefined : (
            <WorkbenchTabStrip
              key={workbenchFolder}
              viewKey={workbenchFolder}
              chat={selectedChatId}
            />
          )
        }
        parentChatId={parentChatId}
        onOpenParent={(parent) => openChat(parent, "preview")}
        banner={<ConnectionBanner connection={connection} />}
        about={aboutInfo}
        onCloseAbout={() => setAboutInfo(undefined)}
        tabStrip={{
          tabs: tabItems,
          activeTabId: tabs.activeTabId,
          onActivate: (tabId) => dispatchTabs({ kind: "activate-tab", tabId }),
          onClose: (tabId) => dispatchTabs({ kind: "close-tab", tabId }),
          onCloseOthers: (tabId) => dispatchTabs({ kind: "close-others", tabId }),
          onCloseRight: (tabId) => dispatchTabs({ kind: "close-right", tabId }),
          onMoveTab: (tabId, index) => dispatchTabs({ kind: "move-tab", tabId, index }),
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
                activePlace?.kind === "blank" ? draftFolder : (workbenchFolder ?? draftFolder)
              }
              mac={mac}
              settingsOpen={settings.open}
              customizeActive={activeTab?.view.kind === "customize"}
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
              onSelectChat={(chatId, intent) => {
                if (intent !== "beside") {
                  openChat(chatId, intent);

                  return;
                }

                const tab = activeWindowTab(currentTabs());
                const pane = tab === undefined ? undefined : tabFocus(tab);

                if (pane === undefined) openChat(chatId, "permanent");
                else dispatchTabs({ kind: "drop-chat", chatId, pane: pane.id, edge: "end" });
              }}
              onSelectDraft={showDraft}
              onDeleteDraft={(draftId) => {
                const found = blankPanes.find((pane) => pane.draft === draftId);

                composerDrafts.forget(`tab:${draftId}`);

                if (found !== undefined) {
                  dispatchTabs({ kind: "close-pane", tabId: found.tabId, pane: found.pane });
                }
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
          {activeTab?.view.kind === "customize" ? (
            <CustomizeSurface
              connection={connection}
              section={activeTab.view.section}
              folder={activeTab.view.folder}
              onSection={(section) =>
                dispatchTabs({
                  kind: "open",
                  place: { kind: "customize", section, folder: undefined },
                  intent: "permanent",
                })
              }
            />
          ) : (
            <WhenOpen connection={connection}>
              {(open) => (
                <ChatStage
                  connection={connection}
                  chatId={selectedChatId}
                  fallbackFolder={activeChat?.folder}
                  mac={mac}
                  chatMinWidth={
                    chatLayout === undefined ? undefined : chatLayoutMinWidth(chatLayout)
                  }
                  screen={{
                    modelsView,
                    activityRecords,
                    chats,
                    onOpenChat: openChild,
                    disabled: !open,
                  }}
                >
                  {activeTab !== undefined && chatLayout !== undefined && (
                    <ChatPanes
                      key={activeTab.id}
                      ref={chatPanes}
                      layout={chatLayout}
                      services={{
                        connection,
                        tabId: activeTab.id,
                        mac,
                        disabled: !open,
                        chats,
                        rowFor: findRow,
                        modelsView,
                        activityRecords,
                        workspaces,
                        draftFolder,
                        onTabAction: dispatchTabs,
                        onSelectFolder: setDraftFolder,
                        onPickFolder: () => fire(pickFolder()),
                        onOpenChat: openChild,
                        onMarkRead: markRead,
                        onOpenInNewWindow: (pane) => {
                          fire(
                            getShellBridge().newWindow(
                              windowUrl(
                                window.location.href,
                                pane.content.kind === "chat" ? pane.content.chat : undefined,
                              ),
                            ),
                          );
                          dispatchTabs({ kind: "detach-pane", tabId: activeTab.id, pane: pane.id });
                        },
                      }}
                    />
                  )}
                </ChatStage>
              )}
            </WhenOpen>
          )}
        </div>
      </ShellLayout>
      <TrustDialogHost />
      <ChatDragGhost />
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
