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
  warmTurnsFeed,
} from "@nyte-ai/sdk/react";
import { useDraftFolder } from "./composer/draft-folder.ts";
import { composerDrafts, draftHasContent, useListedDrafts } from "./composer/drafts.ts";
import { CustomizeSurface } from "./customize/customize.tsx";
import { chatsWithJobs, settleAfter } from "@nyte-ai/sdk/view";
import { ManageProviders } from "./models/picker.tsx";
import { useFooterIdentity } from "./sidebar/footer-identity.ts";
import { openSettings } from "./settings/open-settings.ts";
import { getShellBridge } from "./lib/shell-bridge.ts";
import type { ShellMenuCommand } from "./lib/shell-bridge.ts";
import { useRevealHold } from "./lib/window-reveal.tsx";
import type { PaneLayoutHandle } from "./layout/pane-layout.tsx";
import { focusedPane, listPanes } from "./layout/tree.ts";
import { useChatStage } from "./screens/published-stage.ts";
import { ChatStage } from "./screens/chat-stage.tsx";
import { TrustDialogHost } from "./screens/folder-trust.tsx";
import { ChatDragGhost, chatLayoutMinWidth, ChatPanes } from "./shell/chat-panes.tsx";
import type { ShellAppInfo } from "../shared/bridge-contract.ts";
import { ConnectionBanner } from "./shell/connection-banner.tsx";
import { ShellLayout, useSidebarWidth } from "./shell/layout.tsx";
import { announceArchived } from "./lib/archive-toast.ts";
import { useAttention } from "./shell/use-attention.ts";
import { openFile } from "./workbench/commands.ts";
import { workspaceFile } from "./workbench/paths.ts";
import { workbench } from "./workbench/store.ts";
import { openCode } from "./shell/open-code.tsx";
import { WindowSwitch } from "./shell/window-switch.tsx";
import { BrowserWindow } from "./browser/browser-window.tsx";
import { createDeskStore } from "./shell/desk-store.ts";
import { findChatPane, listDraftPanes } from "./shell/chat-layout.ts";
import type { ChatLayoutAction, WindowLayout } from "./shell/chat-layout.ts";
import type { PaneChatActions } from "./shell/pane-menu.tsx";
import {
  claimMainDesk,
  createWindowLayout,
  keepMainDesk,
  takeOpeningChat,
  windowDesk,
  windowUrl,
} from "./shell/window-layout.ts";
import type { WindowLayoutStore } from "./shell/window-layout.ts";
import { useWindowCommands } from "./shell/use-window-commands.ts";
import { ChatSearch } from "./sidebar/chat-search.tsx";
import { ServerUpdateRow } from "./sidebar/server-update-row.tsx";
import { Sidebar } from "./sidebar/sidebar.tsx";
import type { OpenChatIntent, SidebarDraft } from "./sidebar/sidebar.tsx";
import { preferences as sidebarPreferences } from "./sidebar/sidebar-view.ts";
import { usePersisted } from "./lib/persisted.ts";
import { errorMessage } from "../shared/error-message.ts";

const styles = create({
  screen: { display: "contents" },
  sidebar: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    overflow: "clip",
  },
});

const fire = (work: Promise<unknown>): void => {
  void work.catch(() => undefined);
};

const nextDeskId = (): string => crypto.randomUUID();

interface CustomizeView {
  readonly section: string | undefined;
  readonly folder: string | undefined;
}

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
  /**
   * The window may claim the shared desk, the layout every Mac's main window shows. Without it, or
   * when another window holds that desk, the window gets a desk of its own.
   */
  readonly sharedDesk?: boolean;
}

function keepPaneDrafts(shown: WindowLayout): void {
  composerDrafts.keepDrafts(new Set(listDraftPanes(shown.layout).map((pane) => pane.draft)));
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

function openWindowLayout(connection: Connection, saved: boolean): WindowLayoutStore {
  const local = localArea();
  const self = nextDeskId();
  const main =
    saved && claimMainDesk({ local, session: sessionArea(), window: self, now: Date.now() });

  if (main && local !== undefined) keepMainDesk(local, self);
  const desk = windowDesk(main, sessionArea(), nextDeskId);

  const opening =
    typeof window === "undefined" ? undefined : takeOpeningChat(window.location, window.history);

  return createWindowLayout({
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
            title: "Couldn't change the layout.",
            description: code,
          }),
      }),
    connect: (desk) => workbench.connect(desk),
    createId: nextDeskId,
    drafted: (draft) => draftHasContent(composerDrafts.get(`tab:${draft}`)),
    onChange: keepPaneDrafts,
  });
}

export function App({
  connection,
  initialSidebarOpen = true,
  initialSearchOpen = false,
  sharedDesk = false,
}: AppProps): ReactElement {
  const [layoutStore] = useState(() => openWindowLayout(connection, sharedDesk));
  const layoutSnapshot = useSyncExternalStore(layoutStore.subscribe, layoutStore.getSnapshot);
  const shown = layoutSnapshot.status === "ready" ? layoutSnapshot.shown : undefined;
  const listedDrafts = useListedDrafts();
  const [sidebarOpen, setSidebarOpen] = useState(initialSidebarOpen);
  const [sidebarWidth, setSidebarWidth] = useSidebarWidth();
  const [searchOpen, setSearchOpen] = useState(initialSearchOpen);
  const [draftFolder, setDraftFolder] = useDraftFolder();
  const [aboutInfo, setAboutInfo] = useState<ShellAppInfo | undefined>();
  const [openedChildren, setOpenedChildren] = useState<
    ReadonlyMap<IdChat, { readonly parent: IdChat; readonly row: ChatsRow | undefined }>
  >(() => new Map());
  const [customize, setCustomize] = useState<CustomizeView | undefined>();
  const chatPanes = useRef<PaneLayoutHandle>(null);

  const watchLimit = useWatchLimit();
  const chatsFeed = useChatsFeed(connection, watchLimit.limit);
  const activityFeed = useActivityFeed(connection);
  const modelsFeed = useModelsFeed(connection);
  const workspacesFeed = useWorkspacesFeed(connection);
  const settingsFeed = useSettingsFeed(connection);

  useRevealHold(
    layoutSnapshot.status === "loading" ||
      [chatsFeed, activityFeed, modelsFeed, workspacesFeed].some(
        (feed) => feed.status === "loading",
      ),
  );

  const chats =
    chatsFeed.status === "ready" ? combinedChats(chatsFeed.data.chats, chatsFeed.data.pinned) : [];
  const activityRecords = activityFeed.status === "ready" ? activityFeed.data.records : [];
  const modelsView = modelsFeed.status === "ready" ? modelsFeed.data : undefined;
  const workspaces = workspacesFeed.status === "ready" ? workspacesFeed.data.workspaces : [];
  const pinnedChatIds = new Set(chats.filter((row) => row.pinned === true).map((row) => row.id));
  const archivedChats = useArchivedChats(
    connection,
    usePersisted(sidebarPreferences.sidebarView).archived,
    chats.flatMap((row) => (row.parent === undefined ? [row.id] : [])).join(" "),
  );
  const blocked = summarizeBlockedActivities(activityRecords);
  const jobChatIds = chatsWithJobs(activityRecords);

  const focused = shown === undefined ? undefined : focusedPane(shown.layout).content;
  const panesShown = customize === undefined;
  const selectedChatId =
    customize === undefined && focused?.kind === "chat" ? focused.chat : undefined;
  const activeDraftId =
    customize === undefined && focused?.kind === "draft" ? focused.draft : undefined;
  const activeChat =
    selectedChatId === undefined
      ? undefined
      : (chats.find((row) => row.id === selectedChatId) ?? openedChildren.get(selectedChatId)?.row);

  const mac = getShellBridge().platform === "darwin";
  const identity = useFooterIdentity(connection, workspaces.find((folder) => folder.git)?.path);

  const showPanes = (): void => setCustomize(undefined);

  const dispatchLayout = (action: ChatLayoutAction): void => {
    if (action.kind === "open") showPanes();
    layoutStore.dispatch(action);
  };

  const activeTitle = activeChat?.title;
  const chatStage = useChatStage(selectedChatId);
  const workbenchFolder = chatStage?.folder ?? activeChat?.folder;
  // oxlint-disable-next-line nyte-code/no-direct-effect -- The window title is an OS surface outside React.
  useEffect(() => setWindowTitle(activeTitle), [activeTitle]);

  const openChat = (chatId: IdChat): void => {
    dispatchLayout({ kind: "open", place: { kind: "chat", chatId } });
  };

  const openChild = (child: IdChat, parent: IdChat, row: ChatsRow | undefined): void => {
    setOpenedChildren((current) => new Map(current).set(child, { parent, row }));
    openChat(child);
  };

  const findRow = (chatId: IdChat): ChatsRow | undefined =>
    chats.find((row) => row.id === chatId) ?? openedChildren.get(chatId)?.row;

  const openCustomize = (): void => {
    const folder =
      focused?.kind === "chat"
        ? findRow(focused.chat)?.folder
        : focused?.kind === "draft"
          ? draftFolder
          : undefined;

    setCustomize((current) => ({ section: current?.section, folder: folder ?? current?.folder }));
  };

  const markRead = (chatId: IdChat): void => {
    const row = chats.find((item) => item.id === chatId);

    if (row?.unread === true) {
      fire(connection.call("chats.mark_read", { chat: chatId, sequence: row.sequence }));
    }
  };

  useAttention({
    rows: chatsFeed.status === "ready" ? chats : undefined,
    records: activityFeed.status === "ready" ? activityFeed.data.records : undefined,
    settings: settingsFeed.status === "ready" ? settingsFeed.data.settings : undefined,
    looking: selectedChatId,
    onOpenChat: openChat,
  });

  const focusComposer = (): void => {
    const current = layoutStore.getSnapshot();

    if (current.status === "ready") {
      chatPanes.current?.dispatch("pane.focus", focusedPane(current.shown.layout).id);
    }
  };

  const startNewChat = (): void => {
    dispatchLayout({ kind: "open", place: { kind: "blank" } });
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

  const changePanes = (action: ChatLayoutAction): void => {
    if (panesShown) dispatchLayout(action);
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
      case "split-right":
        changePanes({ kind: "split", edge: "end" });
        break;
      case "split-down":
        changePanes({ kind: "split", edge: "bottom" });
        break;
      case "close-pane":
        if (panesShown) {
          layoutStore.dispatch((current) => ({
            kind: "close-pane",
            pane: focusedPane(current.layout).id,
          }));
        }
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
        openSettings();
        break;
      case "open-code":
        fire(openCode(workbenchFolder ?? draftFolder));
        break;
    }
  };

  const openFolder = (folder: string, file?: string): void => {
    const activeFolder = selectedChatId === undefined ? draftFolder : workbenchFolder;

    if (
      file !== undefined &&
      activeFolder !== undefined &&
      workspaceFile(file, [activeFolder]) !== undefined
    ) {
      showPanes();
      openFile(activeFolder, file);

      return;
    }

    const known =
      file === undefined
        ? undefined
        : workspaceFile(
            file,
            workspaces.map((workspace) => workspace.path),
          )?.view;
    const target = known ?? folder;

    if (file === undefined) {
      startNewChat();
    } else if (activeDraftId === undefined) {
      dispatchLayout({ kind: "open", place: { kind: "blank" } });
    } else {
      showPanes();
    }

    setDraftFolder(target);
    if (known === undefined) {
      fire(
        connection.call("workspaces.add", { id: `workspace_${crypto.randomUUID()}`, path: target }),
      );
    }
    if (file !== undefined) openFile(target, file);
  };

  useWindowCommands(
    { onMenuCommand: runMenuCommand, onLayoutAction: changePanes, onOpenFolder: openFolder },
    mac,
  );

  const draftPanes = shown === undefined ? [] : listDraftPanes(shown.layout);
  const drafts: readonly SidebarDraft[] = [
    ...draftPanes.map((pane) => ({
      id: pane.draft,
      updatedAt: pane.startedAt,
      ...listedDrafts.get(pane.draft),
    })),
    ...[...listedDrafts].flatMap(([id, listed]) =>
      draftPanes.some((pane) => pane.draft === id) ? [] : [{ id, ...listed }],
    ),
  ];

  const showDraft = (draft: string): void => {
    dispatchLayout({
      kind: "open",
      place: {
        kind: "draft",
        draft,
        startedAt: drafts.find((entry) => entry.id === draft)?.updatedAt ?? Date.now(),
      },
    });
  };

  const deleteDraft = (draft: string): void => {
    composerDrafts.forget(`tab:${draft}`);
    layoutStore.dispatch((current) => {
      const pane = listDraftPanes(current.layout).find((entry) => entry.draft === draft)?.pane;

      if (pane === undefined) return undefined;

      return listPanes(current.layout.root).length > 1
        ? { kind: "close-pane", pane }
        : {
            kind: "pane",
            action: {
              kind: "replace",
              pane,
              content: { kind: "draft", draft: nextDeskId(), started_at: Date.now() },
            },
          };
    });
  };

  const selectChat = (chatId: IdChat, intent: OpenChatIntent): void => {
    if (intent === "here" || shown === undefined) {
      openChat(chatId);

      return;
    }

    showPanes();
    layoutStore.dispatch((current) => ({
      kind: "drop-chat",
      chatId,
      pane: focusedPane(current.layout).id,
      edge: "end",
    }));
  };

  const archiveChat = (chatId: IdChat, archived: boolean, next?: IdChat): void => {
    layoutStore.dispatch((current) =>
      archived &&
      next !== undefined &&
      listPanes(current.layout.root).length === 1 &&
      findChatPane(current.layout, chatId) !== undefined
        ? { kind: "open", place: { kind: "chat", chatId: next } }
        : undefined,
    );
    fire(
      layoutStore
        .flushed()
        .then(() => connection.call("chats.archive", { chat: chatId, archived }))
        .then(() => {
          if (archived) announceArchived(chatId, (id) => archiveChat(id, false));
        }),
    );
  };

  const chatActions: PaneChatActions = {
    onPinChat: (chatId, pinned) => fire(connection.call("chats.update", { chat: chatId, pinned })),
    onRenameChat: (chatId, title) => fire(connection.call("chats.update", { chat: chatId, title })),
    onForkChat: (chatId) => {
      const id: IdChat = `chat_${crypto.randomUUID()}`;

      fire(connection.call("chats.fork", { chat: chatId, id }).then(() => openChat(id)));
    },
  };

  return (
    <ManageProviders value={() => openSettings("providers")}>
      <ShellLayout
        cards={panesShown && shown !== undefined}
        sidebarOpen={sidebarOpen}
        sidebarWidth={sidebarWidth}
        onSidebarWidthChange={setSidebarWidth}
        onToggleSidebar={() => setSidebarOpen((open) => !open)}
        mac={mac}
        attention={blocked.blockedChatIds.size > 0}
        codeSwitch={
          window.nyteCode === undefined ? undefined : (
            <WindowSwitch
              here="nyte"
              mac={mac}
              onSwitch={() => fire(openCode(workbenchFolder ?? draftFolder))}
            />
          )
        }
        banner={<ConnectionBanner connection={connection} />}
        about={aboutInfo}
        onCloseAbout={() => setAboutInfo(undefined)}
        sidebar={
          <nav aria-label="Sessions and workspaces" {...props(styles.sidebar)}>
            <Sidebar
              chats={chats}
              drafts={drafts}
              selectedChatId={selectedChatId}
              activeDraftId={activeDraftId}
              blockedChatIds={blocked.blockedChatIds}
              askByChatId={blocked.askByChatId}
              jobChatIds={jobChatIds}
              pinnedChatIds={pinnedChatIds}
              settleAfter={
                settingsFeed.status === "ready"
                  ? settleAfter(settingsFeed.data.settings)
                  : undefined
              }
              more={chatsFeed.status === "ready" && chatsFeed.data.more === true}
              onLoadMore={() => watchLimit.loadMore(chatsFeed)}
              archivedChats={archivedChats}
              workspaces={workspacesFeed.status === "ready" ? workspaces : undefined}
              openFolder={
                activeDraftId === undefined
                  ? (activeChat?.project ?? workbenchFolder ?? draftFolder)
                  : draftFolder
              }
              mac={mac}
              customizeActive={customize !== undefined}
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
                      description: errorMessage(cause),
                    }),
                  )
              }
              onSelectChat={selectChat}
              onWarmChat={(chatId) => void warmTurnsFeed(connection, chatId)}
              onSelectDraft={showDraft}
              onDeleteDraft={deleteDraft}
              onPinChat={(chatId, pinned) =>
                fire(connection.call("chats.update", { chat: chatId, pinned }))
              }
              onArchiveChat={archiveChat}
              onSettleChat={(chatId) => fire(connection.call("chats.settle", { chat: chatId }))}
              onDeleteChat={(chatId) => {
                composerDrafts.forget(`chat:${chatId}`);
                void connection.call("chats.delete", { chat: chatId }).catch((cause: unknown) =>
                  toast.add({
                    type: "error",
                    title: "Couldn't delete the chat.",
                    description: errorMessage(cause),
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
              notice={
                <ServerUpdateRow
                  connection={connection}
                  providerName={(provider) =>
                    modelsView?.providers.find((entry) => entry.id === provider)?.name ?? provider
                  }
                />
              }
            />
          </nav>
        }
      >
        <div {...props(styles.screen)}>
          {customize !== undefined ? (
            <CustomizeSurface
              connection={connection}
              section={customize.section}
              folder={customize.folder}
              onSection={(section) =>
                setCustomize((current) => ({ section, folder: current?.folder }))
              }
              onClose={() => setCustomize(undefined)}
            />
          ) : (
            <WhenOpen connection={connection}>
              {(open) => (
                <ChatStage
                  connection={connection}
                  chatId={selectedChatId}
                  fallbackFolder={selectedChatId === undefined ? draftFolder : activeChat?.folder}
                  mac={mac}
                  chatMinWidth={shown === undefined ? undefined : chatLayoutMinWidth(shown.layout)}
                  screen={{
                    modelsView,
                    activityRecords,
                    chats,
                    onOpenChat: openChild,
                    disabled: !open,
                  }}
                >
                  {shown !== undefined && (
                    <ChatPanes
                      key={shown.tabId}
                      ref={chatPanes}
                      layout={shown.layout}
                      services={{
                        connection,
                        mac,
                        disabled: !open,
                        chats,
                        rowFor: findRow,
                        blockedChatIds: blocked.blockedChatIds,
                        chatActions,
                        findParent: (chatId) =>
                          openedChildren.get(chatId)?.parent ?? findRow(chatId)?.parent,
                        onOpenParent: openChat,
                        modelsView,
                        activityRecords,
                        workspaces,
                        draftFolder,
                        onLayoutAction: dispatchLayout,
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
                          dispatchLayout({ kind: "detach-pane", pane: pane.id });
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
        onSelectChat={openChat}
        onNewChat={startNewChat}
        onOpenFolder={() => fire(pickFolder())}
        onOpenSettings={openSettings}
      />
    </ManageProviders>
  );
}
