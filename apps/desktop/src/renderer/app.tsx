import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ActivityRecord, ChatsRow, IdChat, StoreSequence } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { create, props } from "@stylexjs/stylex";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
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
import { chooseDraftFolder, useDraftFolders, useLastFolder } from "./composer/draft-folder.ts";
import { useWarmRecentChats } from "./shell/use-warm-recent-chats.ts";
import { composerDrafts, draftHasContent, useListedDrafts } from "./composer/drafts.ts";
import { discardDraft } from "./composer/discard-toast.ts";
import {
  backgroundByParent,
  chatsWithJobs,
  chatStatus,
  rowMark,
  settleAfter,
  taskStateForChat,
} from "@nyte-ai/sdk/view";
import { ManageProviders } from "./models/picker.tsx";
import { useFooterIdentity } from "./sidebar/footer-identity.ts";
import { openSettings } from "./settings/open-settings.ts";
import { focusedElement, keyOwner } from "./lib/focus-owner.ts";
import { getShellBridge } from "./lib/shell-bridge.ts";
import type { ShellMenuCommand } from "./lib/shell-bridge.ts";
import { useKeyboardHome } from "./lib/use-keyboard-home.ts";
import { useRevealHold } from "./lib/window-reveal.tsx";
import type { PaneLayoutHandle } from "./layout/pane-layout.tsx";
import { focusedPane, listPanes } from "./layout/tree.ts";
import { useChatStage } from "./shared/published-stage.ts";
import { ChatStage } from "./screens/chat-stage.tsx";
import { HostDialogs } from "./hosts/dialogs.tsx";
import { pickFolder as pickHostFolder } from "./hosts/folder-dialog.tsx";
import { TrustDialogHost } from "./screens/folder-trust.tsx";
import { ChatDragGhost, chatLayoutMinWidth, ChatPanes } from "./shell/chat-panes.tsx";
import type { ShellAppInfo } from "../shared/bridge-contract.ts";
import { ConnectionBanner } from "./shell/connection-banner.tsx";
import { ShellLayout, useSidebarWidth } from "./shell/layout.tsx";
import { announceArchived } from "./lib/archive-toast.ts";
import { useAttention } from "./shell/use-attention.ts";
import { openFile } from "./editor/open-file.ts";
import { workspaceFile } from "./workbench/paths.ts";
import { closeShownTab, holdsKeyboard } from "./workbench/slot-actions.ts";
import { workbench } from "./workbench/store.ts";
import { openCode } from "./editor/open-code.tsx";
import { WindowSwitch } from "./shell/window-switch.tsx";
import { BrowserWindow } from "./browser/browser-window.tsx";
import { createDeskStore } from "./layout/desk-store.ts";
import { findChatPane, listDraftPanes, MAX_CHAT_PANES } from "./shell/chat-layout.ts";
import type { ChatLayoutAction, WindowLayout } from "./shell/chat-layout.ts";
import type { PaneChatActions } from "./shell/pane-menu.tsx";
import {
  createWindowLayout,
  takeOpeningChat,
  windowDesk,
  windowUrl,
} from "./shell/window-layout.ts";
import type { WindowLayoutStore } from "./shell/window-layout.ts";
import { useSidebarOpen } from "./shell/use-sidebar-open.ts";
import { useWindowCommands } from "./shell/use-window-commands.ts";
import { settles as offersSettle } from "./sidebar/chat-menu.tsx";
import { ChatSearch } from "./sidebar/chat-search.tsx";
import { Sidebar } from "./sidebar/sidebar.tsx";
import { MoonPhase } from "./update/moon-phase.tsx";
import { UpdateToasts } from "./update/update-toasts.tsx";
import type { OpenChatIntent, SidebarDraft } from "./sidebar/sidebar.tsx";
import { chatBeside, needingYou, nextNeedingYou } from "./sidebar/chat-steps.ts";
import { preferences as sidebarPreferences } from "./sidebar/sidebar-view.ts";
import { preferences } from "./theme/appearance-store.ts";
import { useNowMinute } from "./lib/use-now-minute.ts";
import { usePersisted } from "./lib/persisted.ts";
import { deferredComponent } from "./lib/deferred-component.ts";
import { usePaneRows } from "./shell/pane-rows.ts";
import { useMenuState } from "./lib/menu-state.ts";
import "./shell/workbench-tabs.ts";
import { WINDOW_COMMANDS } from "../shared/bridge-contract.ts";
import { errorMessage } from "../shared/error-message.ts";

const CustomizeSurface = deferredComponent(
  async () => (await import("./customize/customize.tsx")).CustomizeSurface,
);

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

const orToast = (title: string, work: Promise<unknown>): void => {
  void work.catch((cause: unknown) =>
    toast.add({ type: "error", title, description: errorMessage(cause) }),
  );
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

  await bridge.setZoom(Math.round(((await bridge.getZoom()) + delta) * 10) / 10);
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
  readonly sharedDesk?: boolean;
  /** Onboarding is over the window, so the menu and shortcuts leave the app alone. */
  readonly paused?: boolean;
}

function keepPaneDrafts(shown: WindowLayout): void {
  composerDrafts.keepDrafts(new Set(listDraftPanes(shown.layout).map((pane) => pane.draft)));
}

const LOST_A_RACE: ReadonlySet<string> = new Set(["conflict", "already_open", "not_found"]);

/** What a refused layout change tells the owner: a lost race in plain words, anything else as the server said it. */
export function describeRefusal(code: string, message: string): string {
  return LOST_A_RACE.has(code) ? "It was changed elsewhere at the same time." : message;
}

async function readAllChats(connection: Connection): Promise<readonly ChatsRow[]> {
  const rows: ChatsRow[] = [];

  for (let more = true; more;) {
    const last = rows.at(-1);
    const page = await connection.call(
      "chats.list",
      last === undefined ? {} : { before: { sequence: last.sequence, chat: last.id } },
    );

    rows.push(...page.chats);
    more = page.more === true && page.chats.length > 0;
  }

  return rows;
}

function openWindowLayout(connection: Connection, shared: boolean): WindowLayoutStore {
  const desk = windowDesk(shared, window.sessionStorage, nextDeskId);

  return createWindowLayout({
    opening: takeOpeningChat(window.location, window.history),
    openDesk: () =>
      createDeskStore({
        connection,
        desk: desk.id,
        label: desk.label,
        createId: nextDeskId,
        onRefused: (code, message) =>
          toast.add({
            type: "error",
            id: "desk-refused",
            title: "Couldn't change the layout.",
            description: describeRefusal(code, message),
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
  paused = false,
}: AppProps): ReactElement {
  const [layoutStore] = useState(() => openWindowLayout(connection, sharedDesk));
  const layoutSnapshot = useSyncExternalStore(layoutStore.subscribe, layoutStore.getSnapshot);
  const shown = layoutSnapshot.status === "ready" ? layoutSnapshot.shown : undefined;
  const listedDrafts = useListedDrafts();
  const [sidebarOpen, toggleSidebar] = useSidebarOpen(initialSidebarOpen);
  const [sidebarWidth, setSidebarWidth] = useSidebarWidth();
  const [searchOpen, setSearchOpen] = useState(initialSearchOpen);
  const [lastFolder, setLastFolder] = useLastFolder();
  const folderOfDraft = useDraftFolders(lastFolder);
  const [aboutInfo, setAboutInfo] = useState<ShellAppInfo | undefined>();
  const [openedChildren, setOpenedChildren] = useState<
    ReadonlyMap<IdChat, { readonly parent: IdChat; readonly row: ChatsRow | undefined }>
  >(() => new Map());
  const [customize, setCustomize] = useState<CustomizeView | undefined>();
  const now = useNowMinute();
  const [archivedRevision, setArchivedRevision] = useState(0);
  const [deletingChatIds, setDeletingChatIds] = useState<ReadonlySet<IdChat>>(() => new Set());
  const chatPanes = useRef<PaneLayoutHandle>(null);

  const watchLimit = useWatchLimit();
  const chatsFeed = useChatsFeed(connection, watchLimit.limit);
  const activityFeed = useActivityFeed(connection);
  const modelsFeed = useModelsFeed(connection);
  const workspacesFeed = useWorkspacesFeed(connection);
  const settles = useConnectionState(connection, () => connection.supports("chats.settle"));
  const stopsToDelete = useConnectionState(connection, () =>
    connection.supports("chats.delete", "stop"),
  );
  const settingsFeed = useSettingsFeed(connection);
  const settling =
    settingsFeed.status === "ready" ? settleAfter(settingsFeed.data.settings) : Infinity;

  useRevealHold(
    layoutSnapshot.status === "loading" ||
      [chatsFeed, activityFeed, modelsFeed, workspacesFeed].some(
        (feed) => feed.status === "loading",
      ),
  );

  const listed =
    chatsFeed.status === "ready" ? [...(chatsFeed.data.pinned ?? []), ...chatsFeed.data.chats] : [];
  const chats = [...new Map(listed.map((row) => [row.id, row])).values()];
  const listedChats = useRef(chats);
  const activityRecords = activityFeed.status === "ready" ? activityFeed.data.records : [];
  const modelsView = modelsFeed.status === "ready" ? modelsFeed.data : undefined;
  const workspaces = workspacesFeed.status === "ready" ? workspacesFeed.data.workspaces : [];
  const paneStyle = usePersisted(preferences.paneStyle);
  const archivedChats = useArchivedChats(
    connection,
    usePersisted(sidebarPreferences.sidebarView).archived,
    [archivedRevision, ...chats.flatMap((row) => (row.parent === undefined ? [row.id] : []))].join(
      " ",
    ),
  );
  const blocked = summarizeBlockedActivities(activityRecords);
  const jobChatIds = chatsWithJobs(activityRecords);

  const paneRows = usePaneRows(chats, shown?.layout);
  const findRow = (chatId: IdChat): ChatsRow | undefined =>
    paneRows.find((row) => row.id === chatId) ?? openedChildren.get(chatId)?.row;

  const focused = shown === undefined ? undefined : focusedPane(shown.layout).content;
  const panesShown = customize === undefined;
  const selectedChatId =
    customize === undefined && focused?.kind === "chat" ? focused.chat : undefined;
  const activeDraftId =
    customize === undefined && focused?.kind === "draft" ? focused.draft : undefined;
  const draftFolder = folderOfDraft(activeDraftId);
  const activeChat = selectedChatId === undefined ? undefined : findRow(selectedChatId);

  const mac = getShellBridge().platform === "darwin";
  const identity = useFooterIdentity(connection, workspaces.find((folder) => folder.git)?.path);

  const showPanes = (): void => setCustomize(undefined);

  const dispatchLayout = (action: ChatLayoutAction): void => {
    if (action.kind === "open") showPanes();
    layoutStore.dispatch(action);
  };

  const chatStage = useChatStage(selectedChatId);
  const activeTitle = activeChat?.title ?? chatStage?.chat?.title;
  const workbenchFolder = chatStage?.folder ?? activeChat?.folder;
  const shownFolder = selectedChatId === undefined ? draftFolder : workbenchFolder;
  const folderKnown =
    selectedChatId === undefined || activeChat !== undefined || chatStage !== undefined;
  const codeFolder = folderKnown ? (shownFolder ?? draftFolder) : undefined;
  const workbenchOpen = useSyncExternalStore(
    workbench.subscribe,
    () => shownFolder !== undefined && workbench.getView(shownFolder).expanded,
  );
  // oxlint-disable-next-line nyte-code/no-direct-effect -- Settle and Next Needing You read the list when pressed, so a new list doesn't draw every row again.
  useLayoutEffect(() => {
    listedChats.current = chats;
  });
  // oxlint-disable-next-line nyte-code/no-direct-effect -- The window title is an OS surface outside React.
  useEffect(() => setWindowTitle(activeTitle), [activeTitle]);

  const focusComposer = (): void => {
    const current = layoutStore.getSnapshot();

    if (current.status === "ready") {
      chatPanes.current?.dispatch("pane.focus", focusedPane(current.shown.layout).id);
    }
  };

  const focusOpened = (): void => {
    const from = focusedElement();

    requestAnimationFrame(() => {
      if (focusedElement() === from || keyOwner() === undefined) focusComposer();
    });
  };

  const openChat = (chatId: IdChat): void => {
    dispatchLayout({ kind: "open", place: { kind: "chat", chatId } });
    focusOpened();
  };

  const warmChat = (chatId: IdChat): void => {
    warmTurnsFeed(connection, chatId);
  };

  const openChild = (child: IdChat, parent: IdChat, row: ChatsRow | undefined): void => {
    setOpenedChildren((current) => new Map(current).set(child, { parent, row }));
    openChat(child);
  };

  const openCustomize = (): void => {
    const folder =
      focused?.kind === "chat"
        ? findRow(focused.chat)?.folder
        : focused?.kind === "draft"
          ? folderOfDraft(focused.draft)
          : undefined;

    setCustomize((current) => ({ section: current?.section, folder: folder ?? current?.folder }));
  };

  const readArchivedAgain = (): void => setArchivedRevision((revision) => revision + 1);

  const markRead = (chat: IdChat, sequence: StoreSequence | undefined): void => {
    if (sequence === undefined) return;
    fire(connection.call("chats.mark_read", { chat, sequence }).then(readArchivedAgain));
  };

  useAttention({
    rows: chatsFeed.status === "ready" ? chats : undefined,
    records: activityFeed.status === "ready" ? activityFeed.data.records : undefined,
    settings: settingsFeed.status === "ready" ? settingsFeed.data.settings : undefined,
    looking: selectedChatId,
    onOpenChat: openChat,
    onWarmChat: warmChat,
  });
  useWarmRecentChats(connection, chatsFeed.status === "ready" ? chatsFeed.data.chats : undefined);

  useKeyboardHome(
    () => {
      if (!paused) focusComposer();
    },
    [
      selectedChatId ?? activeDraftId,
      panesShown,
      workbenchOpen,
      ...chats.map(({ id, archived, pinned }) => `${id} ${String(archived)} ${String(pinned)}`),
    ].join(),
  );

  const startNewChat = (): void => {
    dispatchLayout({ kind: "open", place: { kind: "blank" } });
    requestAnimationFrame(focusComposer);
  };

  const selectFolder = (draft: string | undefined, folder: string | undefined): void => {
    if (draft !== undefined) chooseDraftFolder(draft, folder);
    setLastFolder(folder);
  };

  const openBlankIn = (folder: string | undefined): void => {
    dispatchLayout({ kind: "open", place: { kind: "blank" } });
    const current = layoutStore.getSnapshot();
    const opened =
      current.status === "ready" ? focusedPane(current.shown.layout).content : undefined;

    selectFolder(opened?.kind === "draft" ? opened.draft : undefined, folder);
  };

  const startNewChatIn = (folder: string | undefined): void => {
    openBlankIn(folder);
    requestAnimationFrame(focusComposer);
  };

  const addFolder = (path: string): void => {
    if (workspaces.some((workspace) => workspace.path === path)) return;
    orToast(
      "Couldn't add the folder.",
      connection.call("workspaces.add", { id: `workspace_${crypto.randomUUID()}`, path }),
    );
  };

  const pickFolder = async (draft: string | undefined): Promise<void> => {
    const picked = await pickHostFolder(connection, activeChat?.folder ?? draftFolder);
    if (picked === null || picked.length === 0) return;
    selectFolder(draft, picked);
    addFolder(picked);
  };

  const pickFolderForNext = (): void => {
    const untouched =
      activeDraftId !== undefined && !draftHasContent(composerDrafts.get(`tab:${activeDraftId}`));

    fire(pickFolder(untouched ? activeDraftId : undefined));
  };

  const splitPane = (action: "pane.split.right" | "pane.split.down"): void => {
    const current = layoutStore.getSnapshot();

    if (panesShown && current.status === "ready") {
      chatPanes.current?.dispatch(action, focusedPane(current.shown.layout).id);
    }
  };

  const changePanes = (action: ChatLayoutAction): void => {
    if (action.kind === "split") {
      splitPane(action.edge === "bottom" ? "pane.split.down" : "pane.split.right");
    } else if (panesShown) dispatchLayout(action);
  };

  const stepTo = (chatId: IdChat | undefined): void => {
    if (chatId !== undefined) openChat(chatId);
  };

  const settleChat = (chatId: IdChat): void => {
    if (chatId === selectedChatId) {
      stepTo(nextNeedingYou(listedChats.current, blocked.blockedChatIds, chatId, jobChatIds));
    }
    orToast("Couldn't settle the chat.", connection.call("chats.settle", { chat: chatId }));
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
        splitPane("pane.split.right");
        break;
      case "split-down":
        splitPane("pane.split.down");
        break;
      case "close-pane":
        if (panesShown && shownFolder !== undefined && holdsKeyboard()) {
          closeShownTab(shownFolder);
        } else if (panesShown) {
          layoutStore.dispatch((current) => ({
            kind: "close-pane",
            pane: focusedPane(current.layout).id,
          }));
        }
        break;
      case "open-folder":
        pickFolderForNext();
        break;
      case "archive-chat":
        if (selectedChatId !== undefined) {
          archiveOpenChat(selectedChatId, archivedNow !== true);
        }
        break;
      case "search":
        setSearchOpen((open) => !open);
        break;
      case "toggle-sidebar":
        toggleSidebar();
        break;
      case "focus-composer":
        focusComposer();
        break;
      case "next-chat":
        stepTo(chatBeside(selectedChatId, 1));
        break;
      case "previous-chat":
        stepTo(chatBeside(selectedChatId, -1));
        break;
      case "next-needing-you":
        stepTo(
          nextNeedingYou(listedChats.current, blocked.blockedChatIds, selectedChatId, jobChatIds),
        );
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
        fire(openCode(codeFolder, () => pickHostFolder(connection)));
        break;
    }
  };

  const openFolder = (folder: string, file?: string): void => {
    if (
      file !== undefined &&
      shownFolder !== undefined &&
      workspaceFile(file, [shownFolder]) !== undefined
    ) {
      showPanes();
      openFile(shownFolder, file);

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

    openBlankIn(target);
    if (known === undefined) addFolder(target);
    if (file === undefined) requestAnimationFrame(focusComposer);
    else openFile(target, file);
  };

  const archivedNow = activeChat?.archived ?? chatStage?.chat?.archived;
  const needing = needingYou(chats, blocked.blockedChatIds, jobChatIds);

  useMenuState({
    off: paused
      ? [...WINDOW_COMMANDS, "new-chat", "open-folder", "search", "open-code"]
      : [
          ...(panesShown ? [] : ["split-right", "split-down", "close-pane", "focus-composer"]),
          ...(selectedChatId === undefined ? ["archive-chat"] : []),
          ...(chats.length === 0 ? ["next-chat", "previous-chat"] : []),
          ...(needing.some((id) => id !== selectedChatId) ? [] : ["next-needing-you"]),
        ],
    names: {
      ...(sidebarOpen ? { "toggle-sidebar": "Hide Sidebar" } : {}),
      ...(archivedNow === true ? { "archive-chat": "Unarchive Chat" } : {}),
    },
  });

  useWindowCommands(
    {
      onMenuCommand: (command) => {
        if (!paused) runMenuCommand(command);
      },
      onLayoutAction: (action) => {
        if (!paused) changePanes(action);
      },
      onOpenFolder: (folder, file) => {
        if (!paused) openFolder(folder, file);
      },
    },
    mac,
  );

  const draftPanes = shown === undefined ? [] : listDraftPanes(shown.layout);
  const drafts: readonly SidebarDraft[] = [
    ...draftPanes
      .filter((pane) => listedDrafts.has(pane.draft))
      .map((pane) => ({
        id: pane.draft,
        folder: folderOfDraft(pane.draft),
        updatedAt: pane.startedAt,
        ...listedDrafts.get(pane.draft),
      })),
    ...[...listedDrafts].flatMap(([id, listed]) =>
      draftPanes.some((pane) => pane.draft === id)
        ? []
        : [{ id, folder: folderOfDraft(id), ...listed }],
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
    focusOpened();
  };

  const showStarted = (draft: string, chat: IdChat): void => {
    setLastFolder(folderOfDraft(draft));
    layoutStore.dispatch((current) => {
      const pane = listDraftPanes(current.layout).find((entry) => entry.draft === draft)?.pane;

      return pane === undefined
        ? undefined
        : { kind: "pane", action: { kind: "replace", pane, content: { kind: "chat", chat } } };
    });
  };

  const deleteDraft = (draft: string): void => {
    const wasOpen = draftPanes.some((pane) => pane.draft === draft);

    discardDraft(`tab:${draft}`, () => {
      if (wasOpen) showDraft(draft);
    });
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
    const full =
      shown !== undefined &&
      findChatPane(shown.layout, chatId) === undefined &&
      (listPanes(shown.layout.root).length >= MAX_CHAT_PANES ||
        chatPanes.current?.fits?.(focusedPane(shown.layout).id, "end") === false);

    if (intent === "here" || shown === undefined || full) {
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
    focusOpened();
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
    orToast(
      archived ? "Couldn't archive the chat." : "Couldn't bring the chat back.",
      layoutStore
        .flushed()
        .then(() => connection.call("chats.archive", { chat: chatId, archived }))
        .then(() => {
          readArchivedAgain();
          if (archived) announceArchived(chatId, (id) => archiveChat(id, false));
        }),
    );
  };

  const archiveOpenChat = (chatId: IdChat, archived: boolean): void =>
    archiveChat(chatId, archived, chatBeside(chatId, 1) ?? chatBeside(chatId, -1));

  const deleteChat = (chat: IdChat): void => {
    setDeletingChatIds((deleting) => new Set(deleting).add(chat));
    connection.call("chats.delete", { chat, ...(stopsToDelete ? { stop: true } : {}) }).then(
      () => {
        composerDrafts.forgetChat(chat);
        readArchivedAgain();
      },
      (cause: unknown) => {
        setDeletingChatIds((deleting) => new Set([...deleting].filter((id) => id !== chat)));
        toast.add({
          type: "error",
          title: "Couldn't delete the chat.",
          description:
            cause instanceof ServerError && cause.code === "conflict"
              ? "It, or a subagent it started, is still working. Stop each one, then try again."
              : errorMessage(cause),
        });
      },
    );
  };

  const chatActions: PaneChatActions = {
    onPinChat: (chatId, pinned) =>
      orToast(
        "Couldn't pin the chat.",
        connection.call("chats.update", { chat: chatId, pinned }).then(readArchivedAgain),
      ),
    onRenameChat: (chatId, title) =>
      orToast(
        "Couldn't rename the chat.",
        connection.call("chats.update", { chat: chatId, title }).then(readArchivedAgain),
      ),
    onForkChat: (chatId) => {
      const id: IdChat = `chat_${crypto.randomUUID()}`;

      orToast(
        "Couldn't fork the chat.",
        connection.call("chats.fork", { chat: chatId, id }).then(() => openChat(id)),
      );
    },
    onArchiveChat: archiveOpenChat,
    onDeleteChat: deleteChat,
    settler: (chat) => {
      const mark = rowMark(
        taskStateForChat(chat, blocked.blockedChatIds, jobChatIds),
        backgroundByParent(chats, blocked.blockedChatIds).get(chat.id),
      );
      const status = chatStatus(chat, () => mark, { now, after: settling });

      return settles && offersSettle(mark, status) ? () => settleChat(chat.id) : undefined;
    },
    readFamily: async (chat) => {
      const { chats: started, more } = await connection.call("chats.list", { parent: chat });
      const sideChats = started.filter((row) => row.side === true).length;

      return { subagents: started.length - sideChats, sideChats, more: more === true };
    },
  };

  return (
    <ManageProviders value={() => openSettings("providers")}>
      <ShellLayout
        cards={panesShown && shown !== undefined}
        sidebarOpen={sidebarOpen}
        sidebarWidth={sidebarWidth}
        onSidebarWidthChange={setSidebarWidth}
        onToggleSidebar={toggleSidebar}
        mac={mac}
        attention={needing.length > 0}
        codeSwitch={
          window.nyteCode === undefined ? undefined : (
            <WindowSwitch
              here="nyte"
              mac={mac}
              onSwitch={() => fire(openCode(codeFolder, () => pickHostFolder(connection)))}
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
              settleAfter={settling}
              more={chatsFeed.status === "ready" && chatsFeed.data.more === true}
              onLoadMore={() => watchLimit.loadMore(chatsFeed)}
              archivedChats={archivedChats}
              workspaces={workspacesFeed.status === "ready" ? workspaces : undefined}
              openFolder={folderKnown ? (activeChat?.project ?? shownFolder ?? null) : undefined}
              mac={mac}
              customizeActive={customize !== undefined}
              onNewChat={startNewChat}
              onOpenSearch={() => setSearchOpen(true)}
              onOpenCustomize={openCustomize}
              onOpenSettings={() => openSettings()}
              onOpenFolder={pickFolderForNext}
              onNewChatInFolder={(folder) => startNewChatIn(folder ?? undefined)}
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
              onWarmChat={warmChat}
              onSelectDraft={showDraft}
              onDeleteDraft={deleteDraft}
              onPinChat={chatActions.onPinChat}
              onArchiveChat={archiveChat}
              onSettleChat={settles ? settleChat : undefined}
              onDeleteChat={deleteChat}
              onForkChat={chatActions.onForkChat}
              readAllChats={() => readAllChats(connection)}
              readFamily={chatActions.readFamily}
              deletingChatIds={deletingChatIds}
              besideFull={
                shown !== undefined && listPanes(shown.layout.root).length >= MAX_CHAT_PANES
                  ? `${String(MAX_CHAT_PANES)} panes are open, the most a window shows`
                  : undefined
              }
              onRenameChat={chatActions.onRenameChat}
              onCheckForUpdates={() => fire(getShellBridge().checkForUpdates())}
              onOpenExternal={(url) => fire(getShellBridge().openExternal(url))}
              account={identity.account}
              machineName={identity.machineName}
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
                  chatMinWidth={
                    shown === undefined ? undefined : chatLayoutMinWidth(shown.layout, paneStyle)
                  }
                  screen={{
                    modelsView,
                    activityRecords,
                    chats: paneRows,
                    onOpenChat: openChild,
                    onForked: openChat,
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
                        chats: paneRows,
                        rowFor: findRow,
                        blockedChatIds: blocked.blockedChatIds,
                        chatActions,
                        findParent: (chatId) =>
                          openedChildren.get(chatId)?.parent ?? findRow(chatId)?.parent,
                        onOpenParent: openChat,
                        modelsView,
                        activityRecords,
                        workspaces,
                        draftFolder: folderOfDraft,
                        onLayoutAction: dispatchLayout,
                        onSelectFolder: selectFolder,
                        onPickFolder: (draft) => fire(pickFolder(draft)),
                        onNewChat: startNewChatIn,
                        onStartedChat: showStarted,
                        onShowDraft: showDraft,
                        onOpenChat: openChild,
                        onForked: openChat,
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
      <HostDialogs />
      <UpdateToasts />
      <MoonPhase
        connection={connection}
        running={chats.filter(({ status }) => status === "running" || status === "stopping").length}
      />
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
        jobChatIds={jobChatIds}
        mac={mac}
        onSelectChat={openChat}
        onWarmChat={warmChat}
        onNewChat={startNewChat}
        onOpenFolder={pickFolderForNext}
        onOpenSettings={openSettings}
        onOpenCustomize={openCustomize}
        findChats={async (query) => {
          const [open, archived] = await Promise.all([
            connection.call("chats.list", { query }),
            connection.call("chats.list", { query, archived: true }),
          ]);

          return [...open.chats, ...archived.chats];
        }}
        onRestartOnboarding={() => fire(getShellBridge().restartOnboarding())}
      />
    </ManageProviders>
  );
}
