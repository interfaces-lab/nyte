import type { ChatsRow, IdChat, IdWorkspace, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { ConfirmDialog, createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { Button } from "@nyte-ai/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@nyte-ai/ui/context-menu";
import { Icon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { Kbd } from "@nyte-ai/ui/kbd";
import { MenuItem, MenuSeparator } from "@nyte-ai/ui/menu";
import { Row } from "@nyte-ai/ui/row";
import { ScrollArea } from "@nyte-ai/ui/scroll-area";
import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { MouseEvent, ReactElement, ReactNode } from "react";
import {
  backgroundAsk,
  backgroundByParent,
  chatDisplayTitle,
  chatStatus,
  findWorkspace,
  folderView,
  formatTimeAgo,
  groupByWorkspace,
  listChats,
  localSessions,
  parseTimestampMs,
  rowFailure,
  rowMark,
  taskLabel,
  taskStateForChat,
} from "@nyte-ai/sdk/view";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { TaskMark } from "../shared/task-mark.tsx";
import type { ChatStatus, Settling, TaskState } from "@nyte-ai/sdk/view";
import { ChatsSection } from "./chats-section.tsx";
import { ChatListContext, useChatListContext, useFlatList, useShowDrafts } from "./hooks.ts";
import type { ChatLine, WorkspaceChange } from "./hooks.ts";
import { PinnedSection, SettledSection } from "./lists.tsx";
import { ProfileFooter } from "./profile-footer.tsx";
import type { ProfileAccount } from "./profile-footer.tsx";
import { preferences } from "./sidebar-view.ts";
import { usePersisted } from "../lib/persisted.ts";
import { sidebarStyles as styles } from "./sidebar.stylex.ts";
import type { ChatPages } from "@nyte-ai/sdk/react";
import { beginChatDrag, takeDragClick } from "../shell/chat-drag.ts";

const DEFAULT_DRAFT_TITLE = "New Chat";

/** Where a chat opens: in the focused pane, or in a new pane beside it. */
export type OpenChatIntent = "here" | "beside";

export interface SidebarDraft {
  readonly id: string;
  readonly title?: string;
  readonly updatedAt: number;
  /** The chat this draft starts. Its own row stays hidden while the draft is listed. */
  readonly chat?: IdChat;
}

export interface SidebarProps {
  readonly chats: readonly ChatsRow[];
  readonly drafts?: readonly SidebarDraft[];
  readonly selectedChatId?: IdChat;
  readonly activeDraftId?: string;
  readonly blockedChatIds?: ReadonlySet<IdChat>;
  readonly askByChatId?: ReadonlyMap<IdChat, string>;
  /** Chats with a background job still running. */
  readonly jobChatIds?: ReadonlySet<IdChat>;
  readonly pinnedChatIds?: ReadonlySet<IdChat>;
  /** How long a stopped chat stays quiet before it settles, in milliseconds. Never when absent. */
  readonly settleAfter?: number;
  /** The server has older chats than `chats`; `onLoadMore` asks for them. */
  readonly more?: boolean;
  readonly onLoadMore?: () => void;
  /** The archived chats, read while the Archived filter is on. */
  readonly archivedChats?: ChatPages;
  readonly workspaces?: readonly WorkspacesWorkspace[];
  /** The folder the window works in: the open chat's, or the new chat's. */
  readonly openFolder?: string;
  readonly mac: boolean;
  /** Who the footer names: the GitHub account when one is signed in, else the machine. */
  readonly account?: ProfileAccount;
  readonly machineName?: string;
  /** A row over the footer, such as the update the server has still to finish. */
  readonly notice?: ReactNode;
  readonly customizeActive?: boolean;
  readonly onNewChat: () => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCustomize?: () => void;
  readonly onOpenSettings?: () => void;
  readonly onOpenFolder: () => void;
  /** Starts a chat in a workspace's folder, or with null, in no folder. */
  readonly onNewChatInFolder?: (folder: string | null) => void;
  readonly onMarkRead?: (chatIds: readonly IdChat[]) => void;
  readonly onRemoveWorkspace?: (workspace: IdWorkspace) => Promise<"ok" | "busy">;
  readonly onUpdateWorkspace?: (workspace: IdWorkspace, change: WorkspaceChange) => void;
  readonly onSelectChat: (chatId: IdChat, intent: OpenChatIntent) => void;
  /** Starts reading a chat the pointer rests on or presses, so it opens with its rows drawn. */
  readonly onWarmChat?: (chatId: IdChat) => void;
  readonly onSelectDraft: (draftId: string) => void;
  readonly onDeleteDraft: (draftId: string) => void;
  readonly onPinChat: (chatId: IdChat, pinned: boolean) => void;
  /** `next` is the chat the list shows after the archived one, or before it when that was last. */
  readonly onArchiveChat: (chatId: IdChat, archived: boolean, next?: IdChat) => void;
  readonly onSettleChat?: (chatId: IdChat) => void;
  readonly onDeleteChat: (chatId: IdChat) => void;
  readonly onRenameChat: (chatId: IdChat, title: string) => void;
  readonly onCheckForUpdates: () => void;
  readonly onOpenExternal: (url: string) => void;
}

export function normalizeChatTitle(draft: string): string {
  return draft.replaceAll(/\s+/gu, " ").trim();
}

function openIntentForClick(event: MouseEvent): OpenChatIntent {
  return event.button === 1 || ((event.metaKey || event.ctrlKey) && !event.shiftKey)
    ? "beside"
    : "here";
}

function PrimaryActions({
  mac,
  newChatActive,
  customizeActive,
  onNewChat,
  onOpenSearch,
  onOpenCustomize,
  onOpenSettings,
}: {
  readonly mac: boolean;
  readonly newChatActive: boolean;
  readonly customizeActive: boolean;
  readonly onNewChat: () => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCustomize?: () => void;
  readonly onOpenSettings?: () => void;
}): ReactElement {
  return (
    <div {...props(styles.primaryActions)}>
      <Row interactive selected={newChatActive} xstyle={styles.navRow}>
        <Row.Primary
          data-testid="new-chat-button"
          aria-current={newChatActive ? "page" : undefined}
          onClick={onNewChat}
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

      <Row interactive xstyle={styles.navRow}>
        <Row.Primary data-testid="search-button" onClick={onOpenSearch}>
          <Row.Leading xstyle={styles.navLeading}>
            <Icon name="search" size="sm" />
          </Row.Leading>
          <Row.Label>Search</Row.Label>
          <span {...props(styles.shortcutSlot)}>
            <Kbd keys={mac ? ["⌘", "K"] : ["Ctrl", "K"]} />
          </span>
        </Row.Primary>
      </Row>

      <Row interactive selected={customizeActive} xstyle={styles.navRow}>
        <Row.Primary
          aria-haspopup="dialog"
          aria-current={customizeActive ? "page" : undefined}
          onClick={() => onOpenCustomize?.()}
        >
          <Row.Leading xstyle={styles.navLeading}>
            <Icon name="customize" size="sm" />
          </Row.Leading>
          <Row.Label>Customize</Row.Label>
        </Row.Primary>
      </Row>

      <Row interactive xstyle={styles.navRow}>
        <Row.Primary
          aria-keyshortcuts={mac ? "Meta+," : "Control+,"}
          onClick={() => onOpenSettings?.()}
        >
          <Row.Leading xstyle={styles.navLeading}>
            <Icon name="settings" size="sm" />
          </Row.Leading>
          <Row.Label>Settings</Row.Label>
          <span {...props(styles.shortcutSlot)}>
            <Kbd keys={mac ? ["⌘", ","] : ["Ctrl", ","]} />
          </span>
        </Row.Primary>
      </Row>
    </div>
  );
}

function RowAge({ at, now }: { readonly at: number; readonly now: number }): ReactElement {
  return (
    <Row.Meta xstyle={styles.rowMeta}>
      <span {...props(styles.ageText)}>{formatTimeAgo(at, now)}</span>
    </Row.Meta>
  );
}

function DraftRow({
  draft,
  selected,
  now,
  onSelect,
  onDelete,
}: {
  readonly draft: SidebarDraft;
  readonly selected: boolean;
  readonly now: number;
  readonly onSelect: (draftId: string) => void;
  readonly onDelete: (draftId: string) => void;
}): ReactElement {
  const title =
    draft.title !== undefined && draft.title.trim().length > 0
      ? draft.title.trim()
      : DEFAULT_DRAFT_TITLE;

  const row = (
    <Row
      selected={selected}
      revealActions
      data-testid="draft-row"
      data-draft-id={draft.id}
      xstyle={[styles.rowSurface, styles.chatRow, selected && styles.rowSelected]}
    >
      {selected && <Row.Backdrop xstyle={styles.rowSelection} />}
      <Row.Primary
        title={`Draft: ${title}`}
        aria-current={selected ? "page" : undefined}
        onClick={() => onSelect(draft.id)}
      >
        <Row.Leading xstyle={styles.rowIcon}>
          <span role="img" aria-label="Draft" {...props(styles.draftDot)} />
        </Row.Leading>
        <Row.Label xstyle={[styles.rowTitle, styles.draftTitle]}>{title}</Row.Label>
        <RowAge at={draft.updatedAt} now={now} />
      </Row.Primary>
      <Row.Actions
        placement="overlay"
        data-nyte-session-row-actions=""
        xstyle={styles.rowActionsBesideMeta}
      >
        <Button
          size="sm"
          iconOnly
          icon="trash"
          aria-label={`Delete Draft: ${title}`}
          onClick={() => onDelete(draft.id)}
        />
      </Row.Actions>
    </Row>
  );

  return (
    <ContextMenu>
      <ContextMenuTrigger render={row} />
      <ContextMenuContent aria-label={`Options for draft: ${title}`}>
        <MenuItem icon="trash" variant="danger" onClick={() => onDelete(draft.id)}>
          Delete Draft
        </MenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

const WARM_AFTER_MS = 150;

function ChatMark({
  mark,
  status,
  unread,
}: {
  readonly mark: TaskState;
  readonly status: ChatStatus;
  readonly unread: boolean;
}): ReactElement | null {
  if (status === "settled") return null;

  return status === "stopped" && mark === "done" ? (
    <span role="img" aria-label="Stopped" {...props(styles.stoppedMark)}>
      <Icon name="circle-ban" size="sm" />
    </span>
  ) : (
    <TaskMark state={mark} unread={unread} />
  );
}

interface ChatDetail {
  readonly text: string;
  readonly tone: "ask" | "failure" | "plain";
}

function statusText(mark: TaskState, status: ChatStatus): string {
  return status === "stopped" && mark === "done" ? "Stopped" : taskLabel(mark);
}

function ChatRow({
  chat,
  selected,
  pinned,
  mark,
  status,
  detail,
  project,
  now,
  showUpdated,
  onSelect,
  onWarm,
  onPin,
  onArchive,
  onSettle,
  onDelete,
  onRename,
}: {
  readonly chat: ChatsRow;
  readonly selected: boolean;
  readonly pinned: boolean;
  readonly mark: TaskState;
  readonly status: ChatStatus;
  readonly detail?: ChatDetail;
  readonly project?: string;
  readonly now: number;
  readonly showUpdated: boolean;
  readonly onSelect: (chatId: IdChat, intent: OpenChatIntent) => void;
  readonly onWarm?: (chatId: IdChat) => void;
  readonly onPin: (chatId: IdChat, pinned: boolean) => void;
  readonly onArchive: (chatId: IdChat, archived: boolean, next?: IdChat) => void;
  readonly onSettle?: (chatId: IdChat) => void;
  readonly onDelete: (chatId: IdChat) => void;
  readonly onRename: (chatId: IdChat, title: string) => void;
}): ReactElement {
  const title = chatDisplayTitle(chat);
  const unread = chat.unread === true;
  const archived = chat.archived === true;
  const updatedAt = parseTimestampMs(chat.updated_at);

  const [draftName, setDraftName] = useState<string | undefined>(undefined);
  const [confirmDialog] = useState(() => createConfirmHandle<"delete">());
  const returnFocusRef = useRef<HTMLButtonElement>(null);
  const resting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stopResting = (): void => {
    clearTimeout(resting.current);
    resting.current = undefined;
  };

  const commitRename = (): void => {
    if (draftName === undefined) return;
    const normalized = normalizeChatTitle(draftName);
    setDraftName(undefined);
    if (normalized.length > 0 && normalized !== title) {
      onRename(chat.id, normalized);
    }
  };

  if (draftName !== undefined) {
    return (
      <Row data-testid="chat-row-rename" xstyle={[styles.rowSurface, styles.renameRow]}>
        <Row.Leading xstyle={styles.rowIcon}>
          <ChatMark mark={mark} status={status} unread={unread} />
        </Row.Leading>
        <Row.Label>
          <Input
            aria-label={`Rename ${title}`}
            autoFocus
            xstyle={styles.renameInput}
            value={draftName}
            onFocus={(event) => event.currentTarget.select()}
            onValueChange={setDraftName}
            onBlur={commitRename}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== "Escape") return;
              if (event.key === "Enter") commitRename();
              if (event.key === "Escape") setDraftName(undefined);
              requestAnimationFrame(() => returnFocusRef.current?.focus());
            }}
          />
        </Row.Label>
      </Row>
    );
  }

  const handleArchive = (): void => {
    const rows = returnFocusRef.current
      ?.closest("[data-nyte-scrollport]")
      ?.querySelectorAll<HTMLElement>("[data-chat-id]");
    const listed = [...(rows ?? [])].map((row) => row.dataset.chatId);
    const at = listed.indexOf(chat.id);
    const other = (id: string | undefined): id is IdChat => id !== undefined && id !== chat.id;

    onArchive(
      chat.id,
      !archived,
      listed.slice(at + 1).find(other) ?? listed.slice(0, at).findLast(other),
    );
  };

  const titleLine = (
    <>
      <Row.Label xstyle={[styles.rowTitle, styles.chatTitle]}>{title}</Row.Label>
      {showUpdated && <RowAge at={updatedAt} now={now} />}
    </>
  );

  const row = (
    <Row
      selected={selected}
      revealActions
      data-testid="chat-row"
      data-chat-id={chat.id}
      xstyle={[
        styles.rowSurface,
        styles.chatRow,
        selected && styles.rowSelected,
        detail !== undefined && styles.chatRowAsk,
      ]}
    >
      {selected && <Row.Backdrop xstyle={styles.rowSelection} />}
      <Row.Primary
        ref={returnFocusRef}
        aria-current={selected ? "page" : undefined}
        onPointerEnter={() => {
          if (onWarm === undefined || selected) return;
          stopResting();
          resting.current = setTimeout(() => onWarm(chat.id), WARM_AFTER_MS);
        }}
        onPointerLeave={stopResting}
        onPointerDown={(event) => {
          stopResting();
          if (!selected) onWarm?.(chat.id);
          beginChatDrag(chat.id, title, event);
        }}
        onClick={(event) => {
          if (!takeDragClick()) onSelect(chat.id, openIntentForClick(event));
        }}
        onDoubleClick={() => setDraftName(title)}
        onAuxClick={(event) => {
          if (event.button === 1) onSelect(chat.id, "beside");
        }}
      >
        <Row.Leading xstyle={[styles.rowIcon, detail !== undefined && styles.rowIconAsk]}>
          <ChatMark mark={mark} status={status} unread={unread} />
        </Row.Leading>
        {detail === undefined ? (
          titleLine
        ) : (
          <Row.Body>
            <span {...props(styles.chatTitleLine)}>{titleLine}</span>
            <Row.Description xstyle={styles.chatDetail}>
              {project !== undefined && (
                <>
                  <span {...props(styles.chatProject)}>{project}</span>
                  {" · "}
                </>
              )}
              <span
                {...props(
                  detail.tone === "failure" && intent.danger,
                  detail.tone !== "plain" && styles.chatAsk,
                )}
              >
                {detail.text}
              </span>
            </Row.Description>
          </Row.Body>
        )}
      </Row.Primary>
      <Row.Actions
        placement="overlay"
        data-nyte-session-row-actions=""
        xstyle={[styles.rowActionsBesideMeta, detail !== undefined && styles.rowActionsAsk]}
      >
        {onSettle === undefined ? (
          <Button
            size="sm"
            iconOnly
            icon={pinned ? "unpin" : "pin"}
            aria-label={`${pinned ? "Unpin" : "Pin"} ${title}`}
            title={pinned ? "Unpin" : "Pin"}
            onClick={() => onPin(chat.id, !pinned)}
          />
        ) : (
          <Button
            size="sm"
            iconOnly
            icon="checkmark"
            aria-label={`Settle ${title}`}
            title="Settle"
            onClick={() => onSettle(chat.id)}
          />
        )}
        <Button
          size="sm"
          iconOnly
          aria-label={`${archived ? "Restore" : "Archive"} ${title}`}
          title={archived ? "Restore" : "Archive"}
          onClick={handleArchive}
        >
          <span {...props(styles.actionGlyphArchive)}>
            <Icon name={archived ? "unarchive" : "archive"} size="xs" />
          </span>
        </Button>
      </Row.Actions>
    </Row>
  );

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger render={row} />
        <ContextMenuContent aria-label={`Options for ${title}`}>
          <MenuItem icon="split-right" onClick={() => onSelect(chat.id, "beside")}>
            Open to the Side
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={pinned ? "unpin" : "pin"} onClick={() => onPin(chat.id, !pinned)}>
            {pinned ? "Unpin Chat" : "Pin Chat"}
          </MenuItem>
          <MenuItem icon="pencil" onClick={() => setDraftName(title)}>
            Rename Chat…
          </MenuItem>
          {onSettle !== undefined && (
            <MenuItem icon="checkmark" onClick={() => onSettle(chat.id)}>
              Settle Chat
            </MenuItem>
          )}
          <MenuItem icon={archived ? "unarchive" : "archive"} onClick={handleArchive}>
            {archived ? "Restore Chat" : "Archive Chat"}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon="trash"
            variant="danger"
            onClick={() => confirmDialog.openWithPayload("delete")}
          >
            Delete Chat…
          </MenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <ConfirmDialog handle={confirmDialog} finalFocus={returnFocusRef}>
        {() => ({
          title: "Delete Chat",
          confirmLabel: "Delete Chat",
          description: "The chat and its history are deleted. This can't be undone.",
          onConfirm: () => {
            confirmDialog.close();
            onDelete(chat.id);
          },
        })}
      </ConfirmDialog>
    </>
  );
}

export function Sidebar({
  chats,
  drafts = [],
  selectedChatId,
  activeDraftId,
  blockedChatIds,
  askByChatId,
  jobChatIds,
  pinnedChatIds,
  settleAfter = Infinity,
  more = false,
  onLoadMore,
  archivedChats,
  workspaces,
  openFolder,
  mac,
  account,
  machineName,
  notice,
  customizeActive = false,
  onNewChat,
  onOpenSearch,
  onOpenCustomize,
  onOpenSettings,
  onOpenFolder,
  onNewChatInFolder,
  onMarkRead,
  onRemoveWorkspace,
  onUpdateWorkspace,
  onSelectChat,
  onWarmChat,
  onSelectDraft,
  onDeleteDraft,
  onPinChat,
  onArchiveChat,
  onSettleChat,
  onDeleteChat,
  onRenameChat,
  onCheckForUpdates,
  onOpenExternal,
}: SidebarProps): ReactElement {
  const now = useNowMinute();
  const view = usePersisted(preferences.sidebarView);
  const homeVisible = usePersisted(preferences.homeVisible);
  const byStatus = usePersisted(preferences.byStatus);
  const settling: Settling = { now, after: settleAfter };
  const background = backgroundByParent(chats, blockedChatIds);
  const rowState = (chat: ChatsRow): TaskState =>
    rowMark(taskStateForChat(chat, blockedChatIds, jobChatIds), background.get(chat.id));
  const rowStatus = (chat: ChatsRow): ChatStatus => chatStatus(chat, rowState, settling);
  const pages: ChatPages = view.archived
    ? (archivedChats ?? { rows: undefined, more: false, loadMore: () => undefined })
    : { rows: chats, more, loadMore: () => onLoadMore?.() };
  const roots = (pages.rows ?? []).filter((chat) => chat.parent === undefined);
  const rail = (workspaces ?? []).map((workspace) => ({
    ...workspace,
    available: workspace.exists,
  }));
  const groups = groupByWorkspace(roots, rail);
  const homeSessions = localSessions(groups, null);
  const homeListed =
    homeVisible &&
    homeSessions !== undefined &&
    folderView(homeSessions, view, settling, rowState).some((group) => group.sessions.length > 0);

  const describeRow = (chat: ChatsRow, spans: boolean): ChatDetail | undefined => {
    const mark = rowState(chat);
    const status = rowStatus(chat);
    const ask = askByChatId?.get(chat.id) ?? backgroundAsk(mark, background.get(chat.id));
    const failure = status === "stopped" ? rowFailure(chat, mark) : undefined;

    if (ask !== undefined) return { text: ask, tone: "ask" };
    if (failure !== undefined) {
      return { text: failure.text, tone: failure.tone === "danger" ? "failure" : "ask" };
    }

    return spans ? { text: statusText(mark, status), tone: "plain" } : undefined;
  };

  const renderChat = (chat: ChatsRow, { showUpdated, project }: ChatLine): ReactElement => {
    const mark = rowState(chat);
    const status = rowStatus(chat);
    const settles = mark !== "waiting" && (status === "stopped" || status === "needs-you");
    return (
      <ChatRow
        key={chat.id}
        chat={chat}
        selected={chat.id === selectedChatId && activeDraftId === undefined}
        pinned={pinnedChatIds?.has(chat.id) ?? chat.pinned === true}
        mark={mark}
        status={status}
        detail={describeRow(chat, project !== undefined)}
        project={project}
        now={now}
        showUpdated={showUpdated}
        onSelect={onSelectChat}
        onWarm={onWarmChat}
        onPin={onPinChat}
        onArchive={onArchiveChat}
        onSettle={settles ? onSettleChat : undefined}
        onDelete={onDeleteChat}
        onRename={onRenameChat}
      />
    );
  };

  return (
    <ChatListContext
      value={{
        roots,
        groups,
        listed: listChats({ groups, view, settling, chats: rowState }),
        entries: [
          ...(homeListed ? [{ kind: "home" } as const] : []),
          ...rail.map((workspace) => ({ kind: "workspace", ...workspace }) as const),
        ],
        openWorkspace: findWorkspace(openFolder, rail)?.id ?? null,
        marks: rowState,
        settling,
        rowStatus,
        selectedChatId: activeDraftId === undefined ? selectedChatId : undefined,
        drafts,
        activeDraftId,
        more: pages.more,
        loadMore: pages.loadMore,
        renderChat,
        renderDraft: (draft, selected) => (
          <DraftRow
            key={draft.id}
            draft={draft}
            selected={selected}
            now={now}
            onSelect={onSelectDraft}
            onDelete={onDeleteDraft}
          />
        ),
        onNewChat: (folder) =>
          onNewChatInFolder === undefined ? onNewChat() : onNewChatInFolder(folder),
        onMarkRead: (chatIds) => onMarkRead?.(chatIds),
        onArchiveAll: (chatIds) => {
          for (const chatId of chatIds) onArchiveChat(chatId, true);
        },
        onRemoveWorkspace: async (workspace) =>
          onRemoveWorkspace === undefined ? "ok" : onRemoveWorkspace(workspace),
        onUpdateWorkspace: (workspace, change) => onUpdateWorkspace?.(workspace, change),
      }}
    >
      <div {...props(styles.column)}>
        <SidebarActions
          mac={mac}
          customizeActive={customizeActive}
          onNewChat={onNewChat}
          onOpenSearch={onOpenSearch}
          onOpenCustomize={onOpenCustomize}
          {...(onOpenSettings === undefined ? {} : { onOpenSettings })}
        />

        <ScrollArea gutter="none" xstyle={styles.scroll}>
          <PinnedSection />
          <ChatsSection onOpenFolder={onOpenFolder} />
        </ScrollArea>
        {byStatus && <SettledSection />}
        {notice}

        <ProfileFooter
          account={account}
          machineName={machineName}
          mac={mac}
          onCheckForUpdates={onCheckForUpdates}
          onOpenExternal={onOpenExternal}
        />
      </div>
    </ChatListContext>
  );
}

function SidebarActions(
  input: Omit<Parameters<typeof PrimaryActions>[0], "newChatActive">,
): ReactElement {
  const { drafts, activeDraftId, entries, openWorkspace } = useChatListContext();
  const showDrafts = useShowDrafts();
  const flat = useFlatList();

  const listsDrafts =
    showDrafts &&
    (flat || entries.some((entry) => (entry.kind === "home" ? null : entry.id) === openWorkspace));

  const listed = listsDrafts && drafts.some((draft) => draft.id === activeDraftId);

  return <PrimaryActions {...input} newChatActive={activeDraftId !== undefined && !listed} />;
}
