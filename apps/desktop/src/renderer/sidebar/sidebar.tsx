import type { ChatsRow, IdChat, IdWorkspace, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@nyte-ai/ui/context-menu";
import { Icon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { Kbd } from "@nyte-ai/ui/kbd";
import { Loader } from "@nyte-ai/ui/loader";
import { MenuItem, MenuSeparator } from "@nyte-ai/ui/menu";
import { Row } from "@nyte-ai/ui/row";
import { ScrollArea } from "@nyte-ai/ui/scroll-area";
import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { MouseEvent, ReactElement } from "react";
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
  failureLine,
  rowFailure,
  rowMark,
  taskEnded,
  taskLabel,
  taskStateForChat,
} from "@nyte-ai/sdk/view";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { TaskMark } from "../shared/task-mark.tsx";
import type { ChatStatus, Settling, TaskState } from "@nyte-ai/sdk/view";
import { chatBeside } from "./chat-steps.ts";
import { chatMenu, ChatMenuItems, settles } from "./chat-menu.tsx";
import { ChatsSection } from "./chats-section.tsx";
import { useDeleteChat } from "./delete-chat.tsx";
import type { ReadFamily } from "./delete-chat.tsx";
import { ChatListContext, useChatListContext, useFlatList, useShowDrafts } from "./hooks.ts";
import type { ChatLine, WorkspaceChange } from "./hooks.ts";
import { ArchivedFailure, PinnedSection, SettledSection } from "./lists.tsx";
import { ProfileFooter } from "./profile-footer.tsx";
import type { ProfileAccount } from "./profile-footer.tsx";
import { preferences } from "./sidebar-view.ts";
import { composes } from "../lib/composing.ts";
import { usePersisted } from "../lib/persisted.ts";
import { sidebarStyles as styles } from "../chrome/sidebar.stylex.ts";
import { useWarmAtRest } from "./use-warm-at-rest.ts";
import type { ChatPages } from "@nyte-ai/sdk/react";
import { beginChatDrag, takeDragClick } from "../layout/chat-drag.ts";

const DEFAULT_DRAFT_TITLE = "New Chat";

export type OpenChatIntent = "here" | "beside";

export interface SidebarDraft {
  readonly id: string;
  readonly title?: string;
  readonly folder?: string | undefined;
  readonly updatedAt: number;
  readonly chat?: IdChat;
}

export interface SidebarProps {
  readonly chats: readonly ChatsRow[];
  readonly drafts?: readonly SidebarDraft[];
  readonly selectedChatId?: IdChat;
  readonly activeDraftId?: string;
  readonly blockedChatIds?: ReadonlySet<IdChat>;
  readonly askByChatId?: ReadonlyMap<IdChat, string>;
  readonly jobChatIds?: ReadonlySet<IdChat>;
  readonly settleAfter?: number;
  readonly more?: boolean;
  readonly onLoadMore?: () => void;
  readonly archivedChats?: ChatPages;
  readonly workspaces?: readonly WorkspacesWorkspace[];
  /** The folder of what is open: null when it has none, undefined while that isn't known. */
  readonly openFolder?: string | null;
  readonly mac: boolean;
  readonly account?: ProfileAccount;
  readonly machineName?: string;
  readonly customizeActive?: boolean;
  readonly onNewChat: () => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCustomize?: () => void;
  readonly onOpenSettings?: () => void;
  readonly onOpenFolder: () => void;
  readonly onNewChatInFolder?: (folder: string | null) => void;
  readonly onMarkRead?: (chatIds: readonly IdChat[]) => void;
  readonly onRemoveWorkspace?: (workspace: IdWorkspace) => Promise<"ok" | "busy">;
  readonly onUpdateWorkspace?: (workspace: IdWorkspace, change: WorkspaceChange) => void;
  readonly onSelectChat: (chatId: IdChat, intent: OpenChatIntent) => void;
  readonly onWarmChat?: (chatId: IdChat) => void;
  readonly onSelectDraft: (draftId: string) => void;
  readonly onDeleteDraft: (draftId: string) => void;
  readonly onPinChat: (chatId: IdChat, pinned: boolean) => void;
  readonly onArchiveChat: (chatId: IdChat, archived: boolean, next?: IdChat) => void;
  readonly onSettleChat?: (chatId: IdChat) => void;
  readonly onDeleteChat: (chatId: IdChat) => void;
  readonly onForkChat?: (chatId: IdChat) => void;
  readonly readAllChats?: () => Promise<readonly ChatsRow[]>;
  readonly readFamily?: ReadFamily;
  readonly deletingChatIds?: ReadonlySet<IdChat>;
  readonly besideFull?: string | undefined;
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
  deleting,
  besideFull,
  readFamily,
  byStatus,
  onSelect,
  onWarm,
  onPin,
  onArchive,
  onSettle,
  onDelete,
  onFork,
  onRename,
}: {
  readonly chat: ChatsRow;
  readonly deleting: boolean;
  readonly besideFull: string | undefined;
  readonly readFamily: ReadFamily | undefined;
  readonly selected: boolean;
  readonly pinned: boolean;
  readonly mark: TaskState;
  readonly status: ChatStatus;
  readonly detail?: ChatDetail;
  readonly project?: string;
  readonly now: number;
  readonly showUpdated: boolean;
  readonly byStatus: boolean;
  readonly onSelect: (chatId: IdChat, intent: OpenChatIntent) => void;
  readonly onWarm?: (chatId: IdChat) => void;
  readonly onPin: (chatId: IdChat, pinned: boolean) => void;
  readonly onArchive: (chatId: IdChat, archived: boolean, next?: IdChat) => void;
  readonly onSettle?: (chatId: IdChat) => void;
  readonly onDelete: (chatId: IdChat) => void;
  readonly onFork?: (chatId: IdChat) => void;
  readonly onRename: (chatId: IdChat, title: string) => void;
}): ReactElement {
  const title = chatDisplayTitle(chat);
  const unread = chat.unread === true;
  const archived = chat.archived === true;
  const updatedAt = parseTimestampMs(chat.updated_at);

  const [draftName, setDraftName] = useState<string | undefined>(undefined);
  const returnFocusRef = useRef<HTMLButtonElement>(null);
  const question = useDeleteChat({
    chatId: chat.id,
    ended: taskEnded(mark),
    readFamily,
    finalFocus: returnFocusRef,
    onDelete,
  });
  const warming = useWarmAtRest(onWarm);

  const commitRename = (): void => {
    if (draftName === undefined) return;
    const normalized = normalizeChatTitle(draftName);
    setDraftName(undefined);
    if (normalized.length > 0 && normalized !== title) {
      onRename(chat.id, normalized);
    }
  };

  const menu = chatMenu(chat, mark);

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
              if (composes(event.nativeEvent)) return;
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
    onArchive(chat.id, !archived, chatBeside(chat.id, 1) ?? chatBeside(chat.id, -1));
  };

  if (deleting) {
    return (
      <Row
        aria-busy
        data-testid="chat-row"
        xstyle={[styles.rowSurface, styles.chatRow, styles.chatRowAsk, styles.chatDetail]}
      >
        <Row.Leading xstyle={[styles.rowIcon, styles.rowIconAsk]}>
          <Loader />
        </Row.Leading>
        <Row.Body>
          <span {...props(styles.chatTitleLine)}>
            <Row.Label xstyle={[styles.rowTitle, styles.chatTitle]}>{title}</Row.Label>
          </span>
          <Row.Description xstyle={styles.chatDetail}>Deleting…</Row.Description>
        </Row.Body>
      </Row>
    );
  }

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
          if (!selected) warming.rest(chat.id);
        }}
        onPointerLeave={warming.leave}
        onPointerDown={(event) => {
          warming.leave();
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
        {onSettle === undefined || !byStatus ? (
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
          <MenuItem
            icon="split-right"
            disabled={besideFull !== undefined}
            title={besideFull}
            onClick={() => onSelect(chat.id, "beside")}
          >
            Open to the Side
          </MenuItem>
          <MenuSeparator />
          <ChatMenuItems
            title={title}
            chat={menu}
            onPin={(next) => onPin(chat.id, next)}
            onRename={() => setDraftName(title)}
            onFork={onFork && (() => onFork(chat.id))}
            onSettle={onSettle && (() => onSettle(chat.id))}
            onArchive={handleArchive}
            onDelete={question.ask}
          />
        </ContextMenuContent>
      </ContextMenu>
      {question.dialog}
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
  settleAfter = Infinity,
  more = false,
  onLoadMore,
  archivedChats,
  workspaces,
  openFolder,
  mac,
  account,
  machineName,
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
  onForkChat,
  readAllChats,
  readFamily,
  deletingChatIds,
  besideFull,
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
  const draftWorkspace = (draft: SidebarDraft): IdWorkspace | null =>
    findWorkspace(draft.folder, rail)?.id ?? null;
  const homeListed =
    drafts.some((draft) => draft.title !== undefined && draftWorkspace(draft) === null) ||
    (homeVisible &&
      (pages.more ||
        (homeSessions !== undefined &&
          folderView(homeSessions, view, settling, rowState).some(
            (group) => group.sessions.length > 0,
          ))));

  const describeRow = (chat: ChatsRow, spans: boolean): ChatDetail | undefined => {
    const mark = rowState(chat);
    const status = rowStatus(chat);
    const ask = askByChatId?.get(chat.id) ?? backgroundAsk(mark, background.get(chat.id));
    const failure = status === "stopped" ? rowFailure(chat, mark) : undefined;

    if (ask !== undefined) return { text: ask, tone: "ask" };
    if (failure !== undefined) {
      return { text: failureLine(failure), tone: failure.tone === "danger" ? "failure" : "ask" };
    }

    return spans ? { text: statusText(mark, status), tone: "plain" } : undefined;
  };

  const renderChat = (chat: ChatsRow, { showUpdated, project }: ChatLine): ReactElement => {
    const mark = rowState(chat);
    const status = rowStatus(chat);
    return (
      <ChatRow
        key={chat.id}
        chat={chat}
        selected={chat.id === selectedChatId && activeDraftId === undefined}
        pinned={chat.pinned === true}
        mark={mark}
        status={status}
        detail={describeRow(chat, project !== undefined)}
        project={project}
        now={now}
        showUpdated={showUpdated}
        byStatus={byStatus}
        onSelect={onSelectChat}
        onWarm={onWarmChat}
        onPin={onPinChat}
        onArchive={onArchiveChat}
        onSettle={settles(mark, status) ? onSettleChat : undefined}
        onDelete={onDeleteChat}
        onFork={onForkChat}
        deleting={deletingChatIds?.has(chat.id) === true}
        besideFull={besideFull}
        readFamily={readFamily}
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
        openWorkspace:
          openFolder === undefined
            ? undefined
            : (findWorkspace(openFolder ?? undefined, rail)?.id ?? null),
        marks: rowState,
        settling,
        rowStatus,
        selectedChatId: activeDraftId === undefined ? selectedChatId : undefined,
        drafts,
        draftWorkspace,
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
        readAll: () => readAllChats?.() ?? Promise.resolve(roots),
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
          <ChatsSection
            needing={
              chats.filter(
                (chat) =>
                  chat.parent === undefined &&
                  chat.archived !== true &&
                  rowStatus(chat) === "needs-you",
              ).length
            }
            onOpenFolder={onOpenFolder}
          />
          {pages.retry !== undefined && <ArchivedFailure onRetry={pages.retry} />}
        </ScrollArea>
        {byStatus && <SettledSection />}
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
