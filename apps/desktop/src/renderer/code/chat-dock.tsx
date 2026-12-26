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
import { basename, chatDisplayTitle, formatTimeAgo, parseTimestampMs } from "@nyte-ai/sdk/view";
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
import { errorMessage } from "../../shared/error-message.ts";
import { ServerError } from "@nyte-ai/sdk/server";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { MotionConfig } from "motion/react";
import { Activity, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import { addToChat, NO_CHAT, receiveChatExcerpts } from "../shared/add-to-chat.ts";
import { chooseDraftFolder, useDraftFolders } from "../composer/draft-folder.ts";
import { useListedDrafts } from "../composer/drafts.ts";
import type { ComposerFocus } from "../composer/composer.tsx";
import { referenceOpener } from "../editing/reference-opener.ts";
import { ResizeHandle } from "@nyte-ai/ui/resizable";
import type { Persisted } from "../lib/persisted.ts";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { ManageProviders } from "../models/picker.tsx";
import { openSettings } from "../settings/open-settings.ts";
import { ChatScreen } from "../screens/chat-screen.tsx";
import { ChatWindowContext } from "../screens/chat-window.ts";
import type { ChatWindow } from "../screens/chat-window.ts";
import { pickFolder as pickHostFolder } from "../hosts/folder-dialog.tsx";
import { TrustDialogHost } from "../screens/folder-trust.tsx";
import { NewChatScreen } from "../screens/new-chat-screen.tsx";
import { useChatStage } from "../shared/published-stage.ts";
import { TaskMark } from "../shared/task-mark.tsx";
import {
  cardSurface,
  PaneAction,
  PaneActions,
  PaneBody,
  PaneHeader,
  PaneTitle,
} from "../chrome/pane-chrome.tsx";
import { shell } from "../theme/schema.stylex.ts";
import {
  chatMarks,
  clampDockWidth,
  DOCK_DEFAULT,
  DOCK_MIN,
  fileInFolder,
  folderChats,
  openingDock,
  rememberDock,
  showInDock,
  switcherChats,
  windowDock,
} from "./chat-dock-state.ts";
import type { ChatMark, DockMemory, DockShows, KeptDocks } from "./chat-dock-state.ts";
import { baseName } from "./format.ts";
import { sessionArea } from "./terminals.tsx";

const SWITCHER_CHATS = 10;
const DOCK_STEP = 16;
const HAND_ON_FRAMES = 60;

const fire = (work: Promise<unknown>): void => {
  void work.catch(() => undefined);
};

export function useChatDock({
  docks,
  folder,
}: {
  readonly docks: Persisted<KeptDocks>;
  readonly folder: string;
}) {
  const [own] = useState(() => windowDock(sessionArea(), folder));
  const [dock, setDock] = useState(() => openingDock(own.read() ?? docks.get(), folder));
  const inputRef = useRef<ComposerFocus>(null);

  const keep = (next: DockMemory): void => {
    setDock(next);
    own.write(next, Date.now());
    docks.set(rememberDock(docks.get(), folder, next, Date.now()));
  };

  const show = (shows?: DockShows): void => {
    keep(shows === undefined ? { ...dock, open: true } : showInDock(dock, shows));
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  };

  return {
    dock,
    inputRef,
    show,
    toggle: () => (dock.open ? keep({ ...dock, open: false }) : show()),
    close: () => keep({ ...dock, open: false }),
    resize: (width: number) => keep({ ...dock, width }),
  };
}

export interface ChatDockProps {
  readonly connection: Connection;
  readonly folder: string;
  readonly open: boolean;
  readonly shows: DockShows;
  readonly recent: readonly IdChat[];
  readonly drafts: readonly string[];
  readonly width: number;
  readonly onOpenFile: (path: string, options: { readonly line?: number }) => void;
  readonly onShowSection: (section: "files" | "changes") => void;
  readonly inputRef: RefObject<ComposerFocus | null>;
  readonly onShow: (shows?: DockShows) => void;
  readonly onWidthChange: (width: number) => void;
  readonly onClose: () => void;
  readonly openNyte?: (chat?: IdChat) => void;
}

export function ChatDock(props: ChatDockProps): ReactElement {
  return (
    <>
      <Activity mode={props.open ? "visible" : "hidden"}>
        <DockCard {...props} />
      </Activity>
      {!props.open && props.shows.kind !== "list" && (
        <OpenOnExcerpt onOpen={() => props.onShow()} />
      )}
    </>
  );
}

/** Marks the docked chat's button while the dock is hidden. */
export function DockedChatMark({
  connection,
  chat,
}: {
  readonly connection: Connection;
  readonly chat: IdChat;
}): ReactElement | null {
  const chatsFeed = useChatsFeed(connection, useWatchLimit().limit);
  const activityFeed = useActivityFeed(connection);
  const { chats = [], pinned = [] } = chatsFeed.status === "ready" ? chatsFeed.data : {};
  const records = activityFeed.status === "ready" ? activityFeed.data.records : [];
  const mark = chatMarks([...pinned, ...chats], records)(chat);

  return mark === undefined ? null : <TaskMark {...mark} />;
}

type Unlisted = { readonly kind: "gone" } | { readonly kind: "archived"; readonly title: string };

const CREATE_MS = 1500;

function UnlistedChat({
  connection,
  chat,
  onFound,
}: {
  readonly connection: Connection;
  readonly chat: IdChat;
  readonly onFound: (why: Unlisted) => void;
}): null {
  const found = useEffectEvent(onFound);

  useMountEffect(() => {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = (last: boolean): void => {
      connection.call("chats.read", { chat, brief: true }, { signal: stop.signal }).then(
        ({ chat: header }) => {
          if (header.archived === true) found({ kind: "archived", title: header.title });
        },
        (cause: unknown) => {
          if (stop.signal.aborted) return;
          if (!(cause instanceof ServerError) || cause.code !== "not_found") return;
          if (last) found({ kind: "gone" });
          else timer = setTimeout(() => look(true), CREATE_MS);
        },
      );
    };

    look(false);

    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  });

  return null;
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
  const showing = useRef(shows);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- a chat that has started takes the place of its draft only while the dock still shows the draft
  useLayoutEffect(() => {
    showing.current = shows;
  }, [shows]);
  const draftFolder = useDraftFolders(folder)(shows.kind === "draft" ? shows.draft : undefined);
  const watchLimit = useWatchLimit();
  const chatsFeed = useChatsFeed(connection, watchLimit.limit);
  const activityFeed = useActivityFeed(connection);
  const modelsFeed = useModelsFeed(connection);
  const workspacesFeed = useWorkspacesFeed(connection);
  const online = useConnectionState(connection, (state) => state.kind === "open");
  const chat = shows.kind === "chat" ? shows.chat : undefined;
  const stage = useChatStage(chat);
  const [archived, setArchived] = useState<{ readonly chat: IdChat; readonly title: string }>();

  const openChatFile = (path: string, base: string, line?: number): void => {
    const inside = fileInFolder(path, base, folder);

    if (inside === undefined) {
      toast.add({
        type: "error",
        title: `Couldn’t open ${baseName(path)}`,
        description: `It isn’t in ${baseName(folder)}.`,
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
  const markOf = chatMarks(chats, activityRecords);
  const archivedTitle =
    row === undefined && archived !== undefined && archived.chat === chat
      ? archived.title
      : undefined;
  const more = readyChats?.more === true;
  const shown = dragWidth ?? width;

  const title =
    shows.kind === "draft"
      ? "New Chat"
      : shows.kind === "list"
        ? "Chats"
        : row === undefined
          ? (archivedTitle ?? "Chat")
          : chatDisplayTitle(row);
  const chatFolder =
    shows.kind === "chat"
      ? (stage?.folder ?? row?.folder)
      : shows.kind === "draft"
        ? draftFolder
        : folder;

  const startNewChat = (): void => {
    onShow({ kind: "draft", draft: crypto.randomUUID() });
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  };

  const markRead = (read: IdChat): void => {
    const unread = chats.find((item) => item.id === read);

    if (unread?.unread === true) {
      fire(connection.call("chats.mark_read", { chat: read, sequence: unread.sequence }));
    }
  };

  const pickFolder = async (draft: string): Promise<void> => {
    const picked = await pickHostFolder(connection, draftFolder ?? folder);

    if (picked === null || picked.length === 0) return;
    chooseDraftFolder(draft, picked);
    if (workspaces.some((workspace) => workspace.path === picked)) return;
    connection
      .call("workspaces.add", { id: `workspace_${crypto.randomUUID()}`, path: picked })
      .catch((cause: unknown) =>
        toast.add({
          type: "error",
          title: "Couldn’t add the folder",
          description: errorMessage(cause),
        }),
      );
  };

  const stepWidth = (next: number): void => onWidthChange(clampDockWidth(next, measure()));

  return (
    <aside ref={self} aria-label="Chat" {...props(styles.dock, styles.width(shown, DOCK_MIN))}>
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
            detail={
              archivedTitle !== undefined
                ? "Archived"
                : chatFolder === undefined
                  ? undefined
                  : basename(chatFolder)
            }
          />
          <PaneActions>
            <ChatSwitcher
              chats={switcherChats(offered, recent)}
              drafts={drafts.flatMap((draft) => {
                const listed = listedDrafts.get(draft);

                return listed === undefined ? [] : [{ id: draft, title: listed.title }];
              })}
              current={chat}
              markOf={markOf}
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
        {chat !== undefined && readyChats !== undefined && row === undefined && online && (
          <UnlistedChat
            key={chat}
            connection={connection}
            chat={chat}
            onFound={(why) => {
              if (why.kind === "archived") {
                setArchived({ chat, title: why.title });

                return;
              }
              toast.add({ title: "The docked chat was deleted" });
              onShow({ kind: "list" });
            }}
          />
        )}
        <PaneBody>
          <ManageProviders value={() => openSettings("providers")}>
            <ChatWindowContext value={chatWindow}>
              <MotionConfig reducedMotion="user">
                {shows.kind === "chat" ? (
                  <ChatScreen
                    key={shows.chat}
                    connection={connection}
                    chatId={shows.chat}
                    rowFolder={row?.folder}
                    modelsView={modelsView}
                    activityRecords={activityRecords}
                    chats={chats}
                    onOpenChat={(child) => openNyte?.(child)}
                    onForked={(forked) => onShow({ kind: "chat", chat: forked })}
                    onNewChat={startNewChat}
                    disabled={!online}
                    inputRef={inputRef}
                    onMarkRead={markRead}
                  />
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
                    onSelectFolder={(next) => chooseDraftFolder(shows.draft, next)}
                    onPickFolder={() => fire(pickFolder(shows.draft))}
                    onCreatedChat={(created) => {
                      const now = showing.current;

                      if (now.kind === "draft" && now.draft === shows.draft) {
                        onShow({ kind: "chat", chat: created });
                      }
                    }}
                    onShowDraft={() => onShow({ kind: "draft", draft: shows.draft })}
                  />
                ) : (
                  <FolderChats
                    folder={folder}
                    chats={offered}
                    markOf={markOf}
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
  markOf,
  more,
  onPick,
  onPickDraft,
  onNewChat,
  onShowAll,
}: {
  readonly chats: readonly ChatsRow[];
  readonly drafts: readonly { readonly id: string; readonly title: string }[];
  readonly current: IdChat | undefined;
  readonly markOf: (chat: IdChat) => ChatMark | undefined;
  readonly more: boolean;
  readonly onPick: (chat: IdChat) => void;
  readonly onPickDraft: (draft: string) => void;
  readonly onNewChat: () => void;
  readonly onShowAll: () => void;
}): ReactElement {
  const now = useNowMinute();

  return (
    <Menu>
      <MenuTrigger
        render={<Button size="sm" iconOnly icon="chevron-up-down" aria-label="Switch Chat" />}
      />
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
                <MenuRadioItem
                  key={chat.id}
                  value={chat.id}
                  leading={<ChatLead mark={markOf(chat.id)} />}
                  meta={formatTimeAgo(parseTimestampMs(chat.updated_at), now)}
                >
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

function ChatLead({ mark }: { readonly mark: ChatMark | undefined }): ReactElement {
  return mark === undefined ? <Icon name="bubble" size="sm" /> : <TaskMark {...mark} />;
}

function FolderChats({
  folder,
  chats,
  markOf,
  loading,
  more,
  onLoadMore,
  onPick,
  onNewChat,
}: {
  readonly folder: string;
  readonly chats: readonly ChatsRow[];
  readonly markOf: (chat: IdChat) => ChatMark | undefined;
  readonly loading: boolean;
  readonly more: boolean;
  readonly onLoadMore: () => void;
  readonly onPick: (chat: IdChat) => void;
  readonly onNewChat: () => void;
}): ReactElement {
  const now = useNowMinute();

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
                  <ChatLead mark={markOf(chat.id)} />
                </Row.Leading>
                <Row.Label>{chatDisplayTitle(chat)}</Row.Label>
                <Row.Meta>{formatTimeAgo(parseTimestampMs(chat.updated_at), now)}</Row.Meta>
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
    flexShrink: 10_000,
    minHeight: 0,
    marginBlockStart: shell.cardInset,
    marginInlineEnd: shell.cardInset,
  },
  width: (width: number, min: number) => ({ width, minWidth: min }),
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
