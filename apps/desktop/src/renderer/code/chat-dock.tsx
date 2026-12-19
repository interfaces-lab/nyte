import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import {
  useActivityFeed,
  useChatsFeed,
  useConnectionState,
  useModelsFeed,
  useWatchLimit,
  useWorkspacesFeed,
} from "@nyte-ai/sdk/react";
import { basename, chatDisplayTitle } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { Row } from "@nyte-ai/ui/row";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { MotionConfig } from "motion/react";
import { Activity, Fragment, useEffectEvent, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import { addToChat, NO_CHAT, receiveChatExcerpts } from "../composer/add-to-chat.ts";
import { useListedDrafts } from "../composer/drafts.ts";
import type { ComposerFocus } from "../composer/composer.tsx";
import { referenceOpener } from "../editor/reference-opener.ts";
import { ResizeHandle } from "@nyte-ai/ui/resizable";
import type { Persisted } from "../lib/persisted.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { ManageProviders } from "../models/picker.tsx";
import { openSettings } from "../settings/open-settings.ts";
import { ChatScreen, QueuedEditRelease } from "../screens/chat-screen.tsx";
import { ChatWindowContext } from "../screens/chat-window.ts";
import type { ChatWindow } from "../screens/chat-window.ts";
import { TrustDialogHost } from "../screens/folder-trust.tsx";
import { NewChatScreen } from "../screens/new-chat-screen.tsx";
import { useChatStage } from "../screens/published-stage.ts";
import {
  cardSurface,
  PaneAction,
  PaneActions,
  PaneBody,
  PaneHeader,
  PaneTitle,
} from "../shell/pane-chrome.tsx";
import { shell } from "../theme/schema.stylex.ts";
import {
  clampDockWidth,
  DOCK_DEFAULT,
  DOCK_EDITOR_MIN,
  DOCK_MIN,
  fileInFolder,
  folderChats,
  openingDock,
  rememberDock,
  showInDock,
  switcherChats,
} from "./chat-dock-state.ts";
import type { DockMemory, DockShows, KeptDocks } from "./chat-dock-state.ts";
import { baseName } from "./format.ts";

const SWITCHER_CHATS = 10;
const DOCK_STEP = 16;
const HAND_ON_FRAMES = 60;

const fire = (work: Promise<unknown>): void => {
  void work.catch(() => undefined);
};

/**
 * The window's docked chat. It opens as the folder left it, or on `initialChat`; a chat the Nyte
 * app asks for later shows in it.
 */
export function useChatDock({
  docks,
  folder,
  initialChat,
  onShowChat,
}: {
  readonly docks: Persisted<KeptDocks>;
  readonly folder: string;
  readonly initialChat: IdChat | undefined;
  readonly onShowChat: ((listener: (chat: IdChat) => void) => () => void) | undefined;
}) {
  const [dock, setDock] = useState(() => openingDock(docks.get(), folder, initialChat));
  const inputRef = useRef<ComposerFocus>(null);

  const keep = (next: DockMemory): void => {
    setDock(next);
    docks.set(rememberDock(docks.get(), folder, next, Date.now()));
  };

  const show = (shows?: DockShows): void => {
    keep(shows === undefined ? { ...dock, open: true } : showInDock(dock, shows));
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  };

  const showChat = useEffectEvent((chat: IdChat) => show({ kind: "chat", chat }));

  useMountEffect(() => {
    if (initialChat !== undefined) docks.set(rememberDock(docks.get(), folder, dock, Date.now()));

    return onShowChat?.((chat) => showChat(chat));
  });

  return {
    dock,
    inputRef,
    show,
    toggle: () => (dock.open ? keep({ ...dock, open: false }) : show()),
    close: () => keep({ ...dock, open: false }),
    resize: (width: number) => keep({ ...dock, width }),
  };
}

/** The props of {@linkcode ChatDock}, most of them from {@linkcode useChatDock}. */
export interface ChatDockProps {
  /** The connection to the Nyte server the chat runs on. */
  readonly connection: Connection;
  /** The editor's folder, whose chats the dock offers. */
  readonly folder: string;
  /** Whether the dock is showing. A closed dock stays mounted and hidden, so the chat keeps its state. */
  readonly open: boolean;
  /** What the dock shows: a chat, a draft, or the folder's chats. */
  readonly shows: DockShows;
  /** The chats the dock showed, latest first, which its menu lists before the folder's others. */
  readonly recent: readonly IdChat[];
  /** The New Chats the dock left, which its menu offers while they have text. */
  readonly drafts: readonly string[];
  /** The dock's width in pixels. */
  readonly width: number;
  /** Opens a file the chat names, by its path in `folder`, in this window's editor. */
  readonly onOpenFile: (path: string, options: { readonly line?: number }) => void;
  /** Shows one of the sidebar's views: Changes for the Files Changed card's Review. */
  readonly onShowSection: (section: "files" | "changes") => void;
  /** The composer, which the dock focuses when it opens. */
  readonly inputRef: RefObject<ComposerFocus | null>;
  /** Opens the dock on `shows`, or on what it showed last when `shows` is left out. */
  readonly onShow: (shows?: DockShows) => void;
  /** Called as the user drags or steps the dock's edge, with a width already clamped to the window. */
  readonly onWidthChange: (width: number) => void;
  /** Closes the dock. */
  readonly onClose: () => void;
  /** Brings the Nyte app forward, on `chat` when there is one. */
  readonly openNyte?: (chat?: IdChat) => void;
}

/** The chat docked beside Nyte Code's editor. */
export function ChatDock(props: ChatDockProps): ReactElement {
  return (
    <>
      <Activity mode={props.open ? "visible" : "hidden"}>
        <DockCard {...props} />
      </Activity>
      {!props.open && props.shows.kind === "chat" && (
        <OpenOnExcerpt onOpen={() => props.onShow()} />
      )}
    </>
  );
}

function DockCard({
  connection,
  folder,
  shows,
  recent,
  drafts,
  width,
  onOpenFile,
  onShowSection,
  inputRef,
  onShow,
  onWidthChange,
  onClose,
  openNyte,
}: ChatDockProps): ReactElement {
  const self = useRef<HTMLElement>(null);
  const listedDrafts = useListedDrafts();
  const [room, setRoom] = useState(() => window.innerWidth);
  const measure = (): number => {
    const dock = self.current?.getBoundingClientRect();
    const editor = self.current?.previousElementSibling?.getBoundingClientRect();
    const shared = dock === undefined || editor === undefined ? room : dock.right - editor.left;

    setRoom(shared);

    return shared;
  };
  const [drag, setDrag] = useState<{ readonly from: number; readonly room: number }>();
  const [dragWidth, setDragWidth] = useState<number>();
  const [draftFolder, setDraftFolder] = useState<string | undefined>(folder);
  const watchLimit = useWatchLimit();
  const chatsFeed = useChatsFeed(connection, watchLimit.limit);
  const activityFeed = useActivityFeed(connection);
  const modelsFeed = useModelsFeed(connection);
  const workspacesFeed = useWorkspacesFeed(connection);
  const online = useConnectionState(connection, (state) => state.kind === "open");
  const chat = shows.kind === "chat" ? shows.chat : undefined;
  const stage = useChatStage(chat);

  const openChatFile = (path: string, base: string, line?: number): void => {
    const inside = fileInFolder(path, base, folder);

    if (inside === undefined) {
      toast.add({
        type: "error",
        title: `Couldn't open ${baseName(path)}.`,
        description: `It isn't in ${baseName(folder)}.`,
      });

      return;
    }
    onOpenFile(inside, line === undefined ? {} : { line });
  };

  const openUrl = (url: string): void => fire(getShellBridge().openExternal(url));

  const chatWindow: ChatWindow = {
    workbench: false,
    openChanges: (chatFolder, roots, path) => {
      if (path === null) {
        onShowSection("changes");
      } else {
        openChatFile(path, roots.find((root) => root !== undefined && root !== "") ?? chatFolder);
      }
    },
    openFile: (chatFolder, path, lines, kind) => {
      if (kind === "folder") onShowSection("files");
      else openChatFile(path, chatFolder, lines?.start);
    },
    openUrl: (_chatFolder, url) => openUrl(url),
    referenceOpener: (chatFolder) =>
      referenceOpener({
        openFile: (path, lines, kind = "file") =>
          chatWindow.openFile(chatFolder, path, lines, kind),
        openUrl,
      }),
  };

  const readyChats = chatsFeed.status === "ready" ? chatsFeed.data : undefined;
  const rows = readyChats?.chats ?? [];
  const pinned = readyChats?.pinned ?? [];
  const chats = [...pinned, ...rows.filter((row) => !pinned.some((pin) => pin.id === row.id))];
  const offered = folderChats(chats, folder);
  const row = chat === undefined ? undefined : chats.find((item) => item.id === chat);
  const modelsView = modelsFeed.status === "ready" ? modelsFeed.data : undefined;
  const activityRecords = activityFeed.status === "ready" ? activityFeed.data.records : [];
  const workspaces = workspacesFeed.status === "ready" ? workspacesFeed.data.workspaces : [];
  const more = readyChats?.more === true;
  const shown = dragWidth ?? width;

  const title =
    shows.kind === "draft"
      ? "New Chat"
      : shows.kind === "list"
        ? "Chats"
        : row === undefined
          ? "Chat"
          : chatDisplayTitle(row);
  const chatFolder =
    shows.kind === "chat"
      ? (stage?.folder ?? row?.folder)
      : shows.kind === "draft"
        ? draftFolder
        : folder;

  const startNewChat = (): void => {
    setDraftFolder(folder);
    onShow({ kind: "draft", draft: crypto.randomUUID() });
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  };

  const markRead = (read: IdChat): void => {
    const unread = chats.find((item) => item.id === read);

    if (unread?.unread === true) {
      fire(connection.call("chats.mark_read", { chat: read, sequence: unread.sequence }));
    }
  };

  const pickFolder = async (): Promise<void> => {
    const picked = await getShellBridge().pickFolder(draftFolder ?? folder);

    if (picked === null || picked.length === 0) return;
    setDraftFolder(picked);
    fire(
      connection.call("workspaces.add", { id: `workspace_${crypto.randomUUID()}`, path: picked }),
    );
  };

  const stepWidth = (next: number): void => onWidthChange(clampDockWidth(next, measure()));

  return (
    <aside
      ref={self}
      aria-label="Chat"
      {...props(styles.dock, styles.width(shown, DOCK_MIN, DOCK_EDITOR_MIN))}
    >
      <ResizeHandle
        orientation="vertical"
        label="Resize chat"
        rule="none"
        value={{ now: shown, min: DOCK_MIN, max: clampDockWidth(Number.POSITIVE_INFINITY, room) }}
        title="Drag to resize. Double-click to reset."
        xstyle={styles.sash}
        onDragStart={() => setDrag({ from: width, room: measure() })}
        onDrag={(delta) => {
          if (drag !== undefined) setDragWidth(clampDockWidth(drag.from - delta, drag.room));
        }}
        onDragEnd={(commit, delta) => {
          if (commit && drag !== undefined) {
            onWidthChange(clampDockWidth(drag.from - delta, drag.room));
          }
          setDrag(undefined);
          setDragWidth(undefined);
        }}
        onStep={(step) =>
          step.kind === "start"
            ? stepWidth(DOCK_MIN)
            : step.kind === "end"
              ? stepWidth(Number.POSITIVE_INFINITY)
              : stepWidth(width - step.direction * DOCK_STEP * (step.large ? 4 : 1))
        }
        onReset={() => stepWidth(DOCK_DEFAULT)}
      />
      <div {...props(cardSurface, styles.card)}>
        <PaneHeader edge="top">
          <PaneTitle
            label={title}
            detail={chatFolder === undefined ? undefined : basename(chatFolder)}
          />
          <PaneActions>
            <ChatSwitcher
              chats={switcherChats(offered, recent)}
              drafts={drafts.flatMap((draft) => {
                const listed = listedDrafts.get(draft);

                return listed === undefined ? [] : [{ id: draft, title: listed.title }];
              })}
              current={chat}
              more={more || offered.length > SWITCHER_CHATS}
              onPick={(picked) => onShow({ kind: "chat", chat: picked })}
              onPickDraft={(draft) => onShow({ kind: "draft", draft })}
              onNewChat={startNewChat}
              onShowAll={() => onShow({ kind: "list" })}
            />
            {openNyte !== undefined && (
              <PaneAction
                label="Open in Nyte"
                icon="moon"
                shortcut={["⌃", "⇧", "1"]}
                onClick={() => openNyte(chat)}
              />
            )}
            <PaneAction label="Close Chat" icon="x" shortcut={["⌥", "⌘", "B"]} onClick={onClose} />
          </PaneActions>
        </PaneHeader>
        <PaneBody>
          <ManageProviders value={() => openSettings("providers")}>
            <ChatWindowContext value={chatWindow}>
              <MotionConfig reducedMotion="user">
                {shows.kind === "chat" ? (
                  <Fragment key={shows.chat}>
                    <QueuedEditRelease chat={shows.chat} />
                    <ChatScreen
                      connection={connection}
                      chatId={shows.chat}
                      fallbackFolder={row?.folder ?? folder}
                      modelsView={modelsView}
                      activityRecords={activityRecords}
                      chats={chats}
                      onOpenChat={(child) => openNyte?.(child)}
                      disabled={!online}
                      inputRef={inputRef}
                      onMarkRead={markRead}
                    />
                  </Fragment>
                ) : shows.kind === "draft" ? (
                  <NewChatScreen
                    key={shows.draft}
                    draftId={shows.draft}
                    connection={connection}
                    folder={draftFolder}
                    workspaces={workspaces}
                    modelsView={modelsView}
                    disabled={!online}
                    inputRef={inputRef}
                    onSelectFolder={setDraftFolder}
                    onPickFolder={() => fire(pickFolder())}
                    onCreatedChat={(created) => onShow({ kind: "chat", chat: created })}
                  />
                ) : (
                  <FolderChats
                    folder={folder}
                    chats={offered}
                    loading={chatsFeed.status === "loading"}
                    more={more}
                    onLoadMore={() => watchLimit.loadMore(chatsFeed)}
                    onPick={(picked) => onShow({ kind: "chat", chat: picked })}
                    onNewChat={startNewChat}
                  />
                )}
              </MotionConfig>
            </ChatWindowContext>
          </ManageProviders>
        </PaneBody>
      </div>
      <TrustDialogHost />
    </aside>
  );
}

function ChatSwitcher({
  chats,
  drafts,
  current,
  more,
  onPick,
  onPickDraft,
  onNewChat,
  onShowAll,
}: {
  readonly chats: readonly ChatsRow[];
  readonly drafts: readonly { readonly id: string; readonly title: string }[];
  readonly current: IdChat | undefined;
  readonly more: boolean;
  readonly onPick: (chat: IdChat) => void;
  readonly onPickDraft: (draft: string) => void;
  readonly onNewChat: () => void;
  readonly onShowAll: () => void;
}): ReactElement {
  return (
    <Menu>
      <MenuTrigger render={<Button iconOnly icon="chevron-up-down" aria-label="Switch Chat" />} />
      <MenuContent align="end">
        <MenuItem icon="new-chat" onClick={onNewChat}>
          New Chat
        </MenuItem>
        {drafts.length > 0 && (
          <MenuGroup>
            <MenuGroupLabel>Drafts</MenuGroupLabel>
            {drafts.map((draft) => (
              <MenuItem key={draft.id} icon="new-chat" onClick={() => onPickDraft(draft.id)}>
                {draft.title}
              </MenuItem>
            ))}
          </MenuGroup>
        )}
        {chats.length > 0 && (
          <MenuGroup>
            <MenuGroupLabel>Recent Chats</MenuGroupLabel>
            <MenuRadioGroup
              value={current ?? null}
              onValueChange={(value: unknown) => {
                const picked = chats.find((chat) => chat.id === value);

                if (picked !== undefined) onPick(picked.id);
              }}
            >
              {chats.slice(0, SWITCHER_CHATS).map((chat) => (
                <MenuRadioItem key={chat.id} value={chat.id} icon="bubble">
                  {chatDisplayTitle(chat)}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuGroup>
        )}
        {more && (
          <MenuItem icon="list" onClick={onShowAll}>
            Show All Chats
          </MenuItem>
        )}
      </MenuContent>
    </Menu>
  );
}

function FolderChats({
  folder,
  chats,
  loading,
  more,
  onLoadMore,
  onPick,
  onNewChat,
}: {
  readonly folder: string;
  readonly chats: readonly ChatsRow[];
  readonly loading: boolean;
  readonly more: boolean;
  readonly onLoadMore: () => void;
  readonly onPick: (chat: IdChat) => void;
  readonly onNewChat: () => void;
}): ReactElement {
  return (
    <div {...props(styles.list)}>
      <Row interactive>
        <Row.Primary onClick={onNewChat}>
          <Row.Leading>
            <Icon name="new-chat" size="sm" />
          </Row.Leading>
          <Row.Label>New Chat</Row.Label>
        </Row.Primary>
      </Row>
      {chats.length === 0 && !loading && (
        <p {...props(text.base, styles.empty)}>No chats in {basename(folder)} yet.</p>
      )}
      {chats.length > 0 && (
        <ul aria-label={`Chats in ${basename(folder)}`} {...props(styles.rows)}>
          {chats.map((chat) => (
            <Row key={chat.id} render={<li />} interactive>
              <Row.Primary onClick={() => onPick(chat.id)}>
                <Row.Leading>
                  <Icon name="bubble" size="sm" />
                </Row.Leading>
                <Row.Label>{chatDisplayTitle(chat)}</Row.Label>
              </Row.Primary>
            </Row>
          ))}
        </ul>
      )}
      {more && (
        <Button size="sm" variant="ghost" onClick={onLoadMore} xstyle={styles.more}>
          Show More
        </Button>
      )}
    </div>
  );
}

function OpenOnExcerpt({ onOpen }: { readonly onOpen: () => void }): null {
  const open = useEffectEvent(onOpen);

  useMountEffect(() => {
    let handing = false;

    return receiveChatExcerpts((excerpt) => {
      if (handing) return false;
      open();

      return new Promise<HTMLElement>((resolve, reject) => {
        let frames = 0;

        const retryOrReject = (cause: unknown): void => {
          if (cause instanceof Error && cause.message === NO_CHAT && frames < HAND_ON_FRAMES) {
            requestAnimationFrame(attempt);
          } else {
            reject(cause instanceof Error ? cause : new Error(NO_CHAT));
          }
        };

        const attempt = (): void => {
          frames += 1;
          handing = true;
          try {
            const landed = addToChat(excerpt);

            handing = false;
            if (landed === true) resolve(document.body);
            else if (landed === false) retryOrReject(new Error(NO_CHAT));
            else void landed.then(resolve, retryOrReject);
          } catch (cause: unknown) {
            handing = false;
            retryOrReject(cause);
          }
        };

        requestAnimationFrame(attempt);
      });
    });
  });

  return null;
}

const styles = create({
  dock: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flexShrink: 0,
    minHeight: 0,
    marginBlockStart: shell.cardInset,
    marginInlineEnd: shell.cardInset,
  },
  width: (width: number, min: number, editorMin: number) => ({
    width,
    minWidth: min,
    maxWidth: `calc(100% - ${String(editorMin)}px)`,
  }),
  sash: {
    insetBlock: 0,
    insetInlineStart: `calc(-1 * ${shell.cardInset})`,
    width: shell.cardInset,
  },
  card: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
    overflow: "clip",
  },
  list: {
    display: "flex",
    flexDirection: "column",
    gap: space.s2,
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    padding: space.s2,
  },
  rows: {
    display: "flex",
    flexDirection: "column",
    margin: 0,
    padding: 0,
    listStyleType: "none",
  },
  empty: {
    margin: 0,
    paddingInline: space.s2,
    color: role.contentTertiary,
  },
  more: { alignSelf: "flex-start" },
});
