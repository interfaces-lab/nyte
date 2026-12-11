import type {
  ActivityRecord,
  ChatsRow,
  ExtensionsListed,
  IdChat,
  IdEntry,
  StoreItem,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { Loader } from "@nyte-ai/ui/loader";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { ActivityActInput } from "./activity/index.ts";
import { editQueuedMessage, readQueuedMessage, sendMessage } from "./composer/chat-messages.ts";
import { ActivityTray, subagentTasks } from "./activity/index.ts";
import {
  activeWindowTab,
  initialWindowTabs,
  reduceWindowTabs,
  resolveTabShortcut,
  ShellChrome,
  windowTabItems,
} from "./chrome/index.ts";
import type { AppInfo, OpenTabIntent, WindowTabAction, WindowTabsState } from "./chrome/index.ts";
import { BlankConversation, Composer } from "./composer/index.ts";
import type {
  BlankConversationSendInput,
  ComposerEditorHandle,
  ComposerSendInput,
  ParsedPluginCommand,
} from "./composer/index.ts";
import { displayChats, useChatPages } from "./feeds/chat-pages.ts";
import { useDebouncedValue } from "./lib/use-debounced-value.ts";
import type { FeedRegistry } from "./feeds/connection.ts";
import { firstUnreadTurn } from "./transcript/navigation.ts";
import type { WorkspaceRow } from "./feeds/types.ts";
import {
  useActivityFeed,
  useCatalogFeed,
  useChatsFeed,
  useConnectionState,
  useGitFeed,
  useModelsFeed,
  useTurnsFeed,
  useWorkspacesFeed,
} from "./feeds/use-feed.ts";
import { getShellBridge, isDesktopShell } from "./lib/shell-bridge.ts";
import type { ShellMenuCommand } from "./lib/shell-bridge.ts";
import {
  AccountFooter,
  attachSidebarWidth,
  ChatList,
  Sidebar,
  SidebarColumn,
  useSidebarOpen,
  windowSidebar,
} from "./sidebar/index.ts";
import type { SidebarDraftItem } from "./sidebar/index.ts";

const loadTranscript = () =>
  import("./transcript/transcript.tsx").then((mod) => ({ default: mod.Transcript }));

const LazyTranscript = lazy(loadTranscript);

const appStyles = create({
  stage: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  dock: {
    display: "flex",
    flexDirection: "column",
    flexShrink: 0,
  },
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
});

export interface AppProps {
  readonly registry: FeedRegistry;
  readonly initialChatId?: IdChat;
}

const CHAT_PAGE = 50;
const EMPTY_CHATS: readonly ChatsRow[] = [];
const EMPTY_ACTIVITY: readonly ActivityRecord[] = [];
const EMPTY_WORKSPACES: readonly WorkspaceRow[] = [];
const EMPTY_COMMANDS: readonly ExtensionsListed[] = [];
const fire = (work: Promise<unknown>): void => void work.catch(() => undefined);
const nextTabId = (): string => `tab_${crypto.randomUUID()}`;

function setTitle(title: string | undefined): void {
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

function activeChatIdForTabs(tabs: WindowTabsState): IdChat | undefined {
  const active = activeWindowTab(tabs);

  return active.place.kind === "chat" ? active.place.chatId : undefined;
}

function initialTabsState(initialChatId: IdChat | undefined): WindowTabsState {
  const base = initialWindowTabs("tab-initial");

  if (initialChatId === undefined) return base;

  return reduceWindowTabs(
    base,
    { kind: "open", place: { kind: "chat", chatId: initialChatId }, target: "here" },
    nextTabId,
  );
}

export function App({ registry, initialChatId }: AppProps): ReactElement {
  const [tabs, setTabs] = useState<WindowTabsState>(() => initialTabsState(initialChatId));
  const [draftFolder, setDraftFolder] = useState<string | undefined>(undefined);
  const [draftModel, setDraftModel] = useState<StoreModel | undefined>(undefined);
  const [draftThinking, setDraftThinking] = useState<StoreThinking | undefined>(undefined);
  const [searchOpen, setSearchOpen] = useState(false);
  const [sendError, setSendError] = useState<string | undefined>(undefined);
  const [aboutInfo, setAboutInfo] = useState<AppInfo | undefined>(undefined);
  const [archiveRevision, setArchiveRevision] = useState(0);
  const [archivePages, setArchivePages] = useState(1);
  const [chatLimit, setChatLimit] = useState(CHAT_PAGE);
  const [search, setSearch] = useState("");
  const [summaryParent, setSummaryParent] = useState<IdChat>();
  const [openedRow, setOpenedRow] = useState<ChatsRow>();
  const [opened, setOpened] = useState<{
    chat: IdChat;
    turn?: IdEntry;
    sequence?: ChatsRow["sequence"];
  }>();

  const query = useDebouncedValue(search.trim(), 150);
  const [commands, setCommands] = useState<readonly ExtensionsListed[]>(EMPTY_COMMANDS);
  const [dockElement, setDockElement] = useState<HTMLDivElement | null>(null);
  const composerRef = useRef<ComposerEditorHandle | null>(null);
  const sidebarOpen = useSidebarOpen();

  const selectedChatId = activeChatIdForTabs(tabs);
  const activeTab = activeWindowTab(tabs);
  const activeDraftId = activeTab.place.kind === "blank" ? activeTab.id : undefined;

  const connectionState = useConnectionState(registry);
  const chatsFeed = useChatsFeed(registry, chatLimit);
  const turnsFeed = useTurnsFeed(registry, selectedChatId);
  const activityFeed = useActivityFeed(registry);
  const workspacesFeed = useWorkspacesFeed(registry);
  const modelsFeed = useModelsFeed(registry);

  const recent = chatsFeed.data?.chats ?? EMPTY_CHATS;
  const archived = useChatPages(
    registry.connection,
    { archived: true },
    archivePages,
    archiveRevision,
  );
  const results = useChatPages(
    registry.connection,
    { query },
    searchOpen && query !== "" && query === search.trim() ? 1 : 0,
  );
  const chats = displayChats(recent, chatsFeed.data?.pinned);
  const archivedChats = archived.data?.chats ?? EMPTY_CHATS;
  const pinnedChatIds = new Set(
    [...chats, ...archivedChats].filter((row) => row.pinned).map((row) => row.id),
  );
  const workspaces = workspacesFeed.data?.workspaces ?? EMPTY_WORKSPACES;
  const activityRecords = activityFeed.data?.records ?? EMPTY_ACTIVITY;
  const modelsView = modelsFeed.data;

  const activeChat =
    selectedChatId === undefined
      ? undefined
      : (chats.find((row) => row.id === selectedChatId) ??
        archivedChats.find((row) => row.id === selectedChatId));
  const snapshot = turnsFeed.data;
  if (opened?.chat !== snapshot?.chat.id) {
    const row = openedRow?.id === snapshot?.chat.id ? openedRow : activeChat;
    if (snapshot === undefined) {
      setOpened(undefined);
    } else {
      setOpenedRow(undefined);
      setOpened({
        chat: snapshot.chat.id,
        sequence: row?.unread ? row.sequence : undefined,
        turn: row?.unread
          ? firstUnreadTurn(snapshot.turns, snapshot.readThrough, row.sequence)
          : undefined,
      });
    }
  }
  // oxlint-disable-next-line nyte-code/no-direct-effect -- acknowledge an opened chat once its initial snapshot is available.
  useEffect(() => {
    if (opened?.sequence !== undefined) {
      fire(
        registry.connection.call("chats.mark_read", {
          chat: opened.chat,
          sequence: opened.sequence,
        }),
      );
    }
  }, [registry, opened]);

  const activeFolder = turnsFeed.data?.chat.folder ?? activeChat?.folder ?? draftFolder;

  const catalogFeed = useCatalogFeed(registry, activeFolder);
  const gitFeed = useGitFeed(registry, activeFolder);

  const blockedChatIds = new Set<IdChat>();
  const askByChatId = new Map<IdChat, string>();
  let needsYouCount = 0;
  let needsYouUrgent = false;

  for (const record of activityRecords) {
    if (record.state === "blocked") {
      needsYouCount += 1;
      if (record.kind === "permission" || record.kind === "question" || record.kind === "secret") {
        needsYouUrgent = true;
      }
      if (record.chat !== undefined) {
        blockedChatIds.add(record.chat);
        const label = record.title ?? record.msg;
        if (label !== undefined && label.length > 0 && !askByChatId.has(record.chat)) {
          askByChatId.set(record.chat, label);
        }
      }
    }
  }

  const activeRun = turnsFeed.data?.runs.find(
    (run) =>
      run.status === "queued" ||
      run.status === "running" ||
      run.status === "stopping" ||
      run.status === "unresponsive",
  );
  const subagents =
    selectedChatId === undefined
      ? EMPTY_CHATS
      : chats.filter((row) => row.parent === selectedChatId);
  const children = useChatPages(
    registry.connection,
    { parent: selectedChatId },
    selectedChatId !== undefined && selectedChatId === summaryParent ? 1 : 0,
    subagents.length,
  );
  const childRows = new Map(children.data?.chats.map((row) => [row.id, row]));
  for (const row of subagents) childRows.set(row.id, row);
  const summaries = subagentTasks([...childRows.values()], selectedChatId, blockedChatIds);
  const subagentsById = new Map(summaries.map((agent) => [agent.id, agent]));
  const mac = getShellBridge().platform === "darwin";
  const desktop = isDesktopShell() || mac;
  const { connection } = registry;

  const dispatchTabs = (action: WindowTabAction): void => {
    setTabs((current) => {
      const next = reduceWindowTabs(current, action, nextTabId);
      const nextChatId = activeChatIdForTabs(next);
      const nextChat =
        nextChatId === undefined ? undefined : chats.find((row) => row.id === nextChatId);
      setTitle(nextChat?.title);

      return next;
    });
  };

  function startNewChat(options?: { readonly folder?: string | null }): void {
    if (options?.folder !== undefined) {
      setDraftFolder(options.folder ?? undefined);
    }
    setSendError(undefined);
    dispatchTabs({ kind: "open", place: { kind: "blank" }, target: "permanent" });
    composerRef.current?.focus();
  }

  function handleSelectChat(chatId: IdChat, intent: OpenTabIntent = "preview"): void {
    const row =
      chats.find((item) => item.id === chatId) ??
      archivedChats.find((item) => item.id === chatId) ??
      results.data?.chats.find((item) => item.id === chatId);
    setSendError(undefined);
    dispatchTabs({ kind: "open", place: { kind: "chat", chatId }, target: intent });
    setTitle(row?.title);
    if (intent !== "background") setOpenedRow(row);
  }

  function handleClearRemoved(chatId: IdChat): void {
    dispatchTabs({ kind: "close-chats", chatIds: new Set([chatId]) });
  }

  async function handleSendActive(input: ComposerSendInput): Promise<void> {
    if (selectedChatId === undefined) return;
    await sendMessage(connection, selectedChatId, input);
  }

  async function handleSendBlank(input: BlankConversationSendInput): Promise<void> {
    setSendError(undefined);
    try {
      const chatId = await sendMessage(connection, undefined, input, {
        folder: input.folder ?? draftFolder,
        model: input.model ?? draftModel,
        thinking: input.thinking ?? draftThinking,
      });
      dispatchTabs({ kind: "open", place: { kind: "chat", chatId }, target: "here" });
    } catch (cause: unknown) {
      setSendError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function handleAct(input: ActivityActInput): Promise<void> {
    await connection.call("activity.act", input);
  }

  async function handlePickFolder(): Promise<void> {
    const picked = await getShellBridge().pickFolder(activeFolder);
    if (picked === null || picked.length === 0) return;
    setDraftFolder(picked);
    fire(connection.call("workspaces.add", { id: `ws_${crypto.randomUUID()}`, path: picked }));
  }

  function loadArchived(): void {
    setArchiveRevision((value) => value + 1);
  }

  function handlePinChat(chatId: IdChat, pinned: boolean): void {
    fire(
      connection.call("chats.update", { chat: chatId, pinned }).then(() => {
        if (archivedChats.some((row) => row.id === chatId)) loadArchived();
      }),
    );
  }

  useMountEffect(() => {
    fire(
      connection
        .call("commands.list", {})
        .then((result) => setCommands(result.commands))
        .catch(() => undefined),
    );
    const bridge = getShellBridge();
    const offMenu = bridge.onMenuCommand((command: ShellMenuCommand) => {
      switch (command) {
        case "about":
          fire(
            bridge.getAppInfo().then((info) => {
              setAboutInfo({
                name: info.name,
                version: info.version,
                os: info.platform,
                arch: info.arch,
                electron: info.electronVersion,
                chrome: "",
              });
            }),
          );
          break;
        case "new-chat":
          startNewChat();
          break;
        case "new-tab":
          dispatchTabs({ kind: "new-tab" });
          break;
        case "close-tab":
          setTabs((current) =>
            reduceWindowTabs(
              current,
              { kind: "close-tab", tabId: activeWindowTab(current).id },
              nextTabId,
            ),
          );
          break;
        case "reopen-tab":
          dispatchTabs({ kind: "reopen-tab" });
          break;
        case "search":
          setSearchOpen(true);
          break;
        case "toggle-sidebar":
          windowSidebar.toggle();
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
      }
    });

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing) return;
      const tabShortcut = resolveTabShortcut(event, mac);
      if (tabShortcut !== undefined) {
        event.preventDefault();
        dispatchTabs(tabShortcut);

        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "n") {
        event.preventDefault();
        startNewChat();
      } else if (key === "b") {
        event.preventDefault();
        windowSidebar.toggle();
      } else if (key === "k") {
        event.preventDefault();
        setSearchOpen((open) => !open);
      } else if (key === "l") {
        event.preventDefault();
        composerRef.current?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      offMenu();
      window.removeEventListener("keydown", onKeyDown);
    };
  });

  const drafts: readonly SidebarDraftItem[] = tabs.tabs
    .filter((tab) => tab.place.kind === "blank")
    .map((tab) => ({
      id: tab.id,
      ...(draftFolder !== undefined ? { folder: draftFolder } : {}),
      text: "",
      updatedAt: 0,
    }));

  const tabItems = windowTabItems(tabs, chats, blockedChatIds);

  const connectionBanner =
    connectionState.kind === "connecting" || connectionState.kind === "away" ? (
      <div role="status" {...props(appStyles.banner)}>
        <Loader />
        <span>Can&rsquo;t reach the host. Reconnecting&hellip;</span>
      </div>
    ) : undefined;

  return (
    <ShellChrome
      sidebarOpen={sidebarOpen}
      onToggleSidebar={windowSidebar.toggle}
      sidebarSlotRef={attachSidebarWidth}
      mac={mac}
      desktop={desktop}
      needsYouExtraCount={needsYouCount}
      needsYouExtraUrgent={needsYouUrgent}
      banner={connectionBanner}
      about={aboutInfo}
      onCloseAbout={() => setAboutInfo(undefined)}
      tabStrip={{
        tabs: tabItems,
        activeTabId: tabs.activeTabId,
        pinnedChatIds,
        onActivate: (tabId) => dispatchTabs({ kind: "activate-tab", tabId }),
        onClose: (tabId) => dispatchTabs({ kind: "close-tab", tabId }),
        onKeep: (tabId) => dispatchTabs({ kind: "keep-tab", tabId }),
        onOpenParent: (parent) => handleSelectChat(parent, "permanent"),
        onNewTab: () => dispatchTabs({ kind: "new-tab" }),
        onReorder: (tabIds, tabId) => dispatchTabs({ kind: "reorder", tabIds, tabId }),
        onCloseOthers: (tabId) => dispatchTabs({ kind: "close-others", tabId }),
        onCloseToRight: (tabId) => dispatchTabs({ kind: "close-right", tabId }),
        chat: {
          rename: (chatId, title) => fire(connection.call("chats.update", { chat: chatId, title })),
          pin: (chat) => handlePinChat(chat.id, !pinnedChatIds.has(chat.id)),
          markRead: (chatId) => {
            const row = chats.find((item) => item.id === chatId);
            if (row !== undefined) {
              fire(connection.call("chats.mark_read", { chat: chatId, sequence: row.sequence }));
            }
          },
          archive: (chat) =>
            fire(
              connection
                .call("chats.archive", { chat: chat.id, archived: chat.archived !== true })
                .then(() => {
                  if (chat.archived !== true) handleClearRemoved(chat.id);
                  loadArchived();
                }),
            ),
          remove: (chatId) =>
            fire(
              connection.call("chats.delete", { chat: chatId }).then(() => {
                handleClearRemoved(chatId);
                loadArchived();
              }),
            ),
        },
      }}
      sidebar={
        <Sidebar desktop={desktop}>
          <SidebarColumn>
            <ChatList
              chats={chats}
              archivedChats={archivedChats}
              workspaces={workspaces}
              drafts={drafts}
              activeDraftId={activeDraftId}
              selectedChatId={selectedChatId}
              blockedChatIds={blockedChatIds}
              pinnedChatIds={pinnedChatIds}
              askByChatId={askByChatId}
              loading={chatsFeed.status === "loading"}
              openWorkspacePath={activeFolder ?? null}
              onLoadOlder={
                chatsFeed.data?.more && chatsFeed.data.limit === chatLimit
                  ? () => setChatLimit((value) => value + CHAT_PAGE)
                  : undefined
              }
              onLoadArchived={
                archived.data?.more && !archived.loading
                  ? () => setArchivePages((value) => value + 1)
                  : undefined
              }
              searchOpen={searchOpen}
              onSearchQueryChange={setSearch}
              searchResults={results.data?.chats}
              searchLoading={results.loading || query !== search.trim()}
              onSearchOpenChange={setSearchOpen}
              mac={mac}
              strip
              onSelectChat={handleSelectChat}
              onSelectDraft={(draftId) => dispatchTabs({ kind: "activate-tab", tabId: draftId })}
              onDeleteDraft={(draftId) => dispatchTabs({ kind: "close-tab", tabId: draftId })}
              onNewChat={startNewChat}
              onOpenFolder={() => fire(handlePickFolder())}
              onRenameChat={(chatId, title) =>
                fire(connection.call("chats.update", { chat: chatId, title }))
              }
              onArchiveChat={(chatId, archived) =>
                fire(
                  connection.call("chats.archive", { chat: chatId, archived }).then(() => {
                    if (archived) handleClearRemoved(chatId);
                    loadArchived();
                  }),
                )
              }
              onArchiveChats={(chatIds, archived) =>
                fire(
                  Promise.all(
                    chatIds.map((chat) => connection.call("chats.archive", { chat, archived })),
                  ).then(() => {
                    if (archived) {
                      for (const chatId of chatIds) handleClearRemoved(chatId);
                    }
                    loadArchived();
                  }),
                )
              }
              onDeleteChat={(chatId) =>
                fire(
                  connection.call("chats.delete", { chat: chatId }).then(() => {
                    handleClearRemoved(chatId);
                    loadArchived();
                  }),
                )
              }
              onForkChat={(chatId) =>
                fire(
                  connection.call("chats.fork", {
                    chat: chatId,
                    id: `chat_${crypto.randomUUID()}`,
                  }),
                )
              }
              onMarkRead={(chatIds) => {
                for (const chatId of chatIds) {
                  const row = chats.find((item) => item.id === chatId);
                  if (row !== undefined) {
                    fire(
                      connection.call("chats.mark_read", { chat: chatId, sequence: row.sequence }),
                    );
                  }
                }
              }}
              onPinChat={handlePinChat}
              onRemoveWorkspace={(workspaceId) =>
                connection.call("workspaces.remove", { workspace: workspaceId })
              }
            />
            <AccountFooter
              mac={mac}
              onCheckForUpdates={() => fire(getShellBridge().checkForUpdates())}
              onOpenExternal={(url) => fire(getShellBridge().openExternal(url))}
            />
          </SidebarColumn>
        </Sidebar>
      }
    >
      <div {...props(appStyles.stage)}>
        {selectedChatId === undefined ? (
          <BlankConversation
            active
            folder={draftFolder}
            workspaces={workspaces}
            repository={gitFeed.data?.change.repository}
            modelsView={modelsView}
            model={draftModel}
            thinking={draftThinking}
            catalog={catalogFeed.data?.catalog}
            inputRef={(handle) => {
              composerRef.current = handle;
            }}
            onSelectFolder={(folder) => setDraftFolder(folder ?? undefined)}
            onPickFolder={() => fire(handlePickFolder())}
            onSelectModel={(model, thinking) => {
              setDraftModel(model);
              if (thinking !== undefined) setDraftThinking(thinking);
            }}
            onSelectThinking={(thinking) => setDraftThinking(thinking)}
            onToggleStarModel={(model, starred) =>
              fire(connection.call("models.set_listing", { model, starred }))
            }
            status={sendError === undefined ? undefined : { kind: "refused", message: sendError }}
            onSend={handleSendBlank}
          />
        ) : (
          <>
            <Suspense fallback={null}>
              <LazyTranscript
                registry={registry}
                chatId={selectedChatId}
                snapshot={turnsFeed.data}
                unreadTurnId={opened?.turn}
                loading={turnsFeed.status === "loading"}
                error={turnsFeed.error}
                cwd={activeFolder}
                dock={dockElement}
                onReadEntry={async (entry) => {
                  const result = await connection.call("entries.read", {
                    chat: selectedChatId,
                    entry,
                  });

                  return result.entry;
                }}
                onFork={(entryId) =>
                  fire(
                    connection.call("chats.fork", {
                      chat: selectedChatId,
                      entry: entryId,
                      id: `chat_${crypto.randomUUID()}`,
                    }),
                  )
                }
                onCompact={async () => {
                  await connection.call("chats.compact", {
                    chat: selectedChatId,
                    id: `entry_${crypto.randomUUID()}`,
                  });
                }}
                subagentsById={subagentsById}
                onRequestSubagents={() => setSummaryParent(selectedChatId)}
                onOpenSubagent={(subId) => handleSelectChat(subId, "permanent")}
                onOpenUrl={(url) => fire(getShellBridge().openExternal(url))}
                onRemoveInboxItem={(item: IdEntry) =>
                  fire(connection.call("inbox.remove", { chat: selectedChatId, item }))
                }
                onDeliverInbox={() =>
                  fire(connection.call("inbox.deliver", { chat: selectedChatId }))
                }
                focusComposer={() => composerRef.current?.focus()}
              />
            </Suspense>
            <div ref={setDockElement} {...props(appStyles.dock)}>
              <ActivityTray
                records={activityRecords}
                chatId={selectedChatId}
                chats={subagents}
                onAct={handleAct}
                onSelectChat={(chatId) => handleSelectChat(chatId, "permanent")}
                onStopChat={async (chatId) => {
                  const read = await connection.call("chats.read", { chat: chatId });
                  const runningRun = read.runs.find(
                    (run) =>
                      run.status === "queued" ||
                      run.status === "running" ||
                      run.status === "stopping" ||
                      run.status === "unresponsive",
                  );
                  if (runningRun !== undefined) {
                    await connection.call("runs.stop", { chat: chatId, run: runningRun.id });
                  }
                }}
              />
              <Composer
                chatId={selectedChatId}
                folder={activeFolder}
                running={activeRun !== undefined}
                stopping={activeRun?.status === "stopping"}
                disabled={connectionState.kind !== "open"}
                pending={turnsFeed.data?.inbox}
                modelsView={modelsView}
                model={turnsFeed.data?.chat.model}
                thinking={turnsFeed.data?.chat.thinking}
                catalog={catalogFeed.data?.catalog}
                commands={commands}
                repository={gitFeed.data?.change.repository}
                inputRef={composerRef}
                onPickFolder={() => fire(handlePickFolder())}
                onSelectModel={(model, thinking) =>
                  fire(
                    connection.call("chats.update", {
                      chat: selectedChatId,
                      model,
                      ...(thinking !== undefined ? { thinking } : {}),
                    }),
                  )
                }
                onSelectThinking={(thinking) =>
                  fire(connection.call("chats.update", { chat: selectedChatId, thinking }))
                }
                onToggleStarModel={(model, starred) =>
                  fire(connection.call("models.set_listing", { model, starred }))
                }
                onRemoveInboxItem={(item: IdEntry) =>
                  fire(connection.call("inbox.remove", { chat: selectedChatId, item }))
                }
                onReadInboxItem={(item) => readQueuedMessage(connection, selectedChatId, item)}
                onEditInboxItem={(item: StoreItem, input: ComposerSendInput) =>
                  editQueuedMessage(connection, selectedChatId, item, input.text)
                }
                onMoveInboxItem={(item: IdEntry, after: IdEntry | null) =>
                  fire(
                    connection.call("inbox.move", {
                      chat: selectedChatId,
                      item,
                      ...(after !== null ? { after } : {}),
                    }),
                  )
                }
                onDeliverInbox={() =>
                  fire(connection.call("inbox.deliver", { chat: selectedChatId }))
                }
                onRunCommand={(parsed: ParsedPluginCommand) =>
                  fire(
                    connection.call("commands.run", {
                      id: `cmd_${crypto.randomUUID()}`,
                      name: parsed.name,
                      chat: selectedChatId,
                      ...(parsed.argument.length > 0 ? { text: parsed.argument } : {}),
                    }),
                  )
                }
                onSend={handleSendActive}
                onStop={() => {
                  if (activeRun !== undefined) {
                    fire(
                      connection.call("runs.stop", {
                        chat: selectedChatId,
                        run: activeRun.id,
                        force: activeRun.status === "unresponsive",
                      }),
                    );
                  }
                }}
              />
            </div>
          </>
        )}
      </div>
    </ShellChrome>
  );
}
