import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { ConfirmDialog, createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { Button } from "@nyte-ai/ui/button";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@nyte-ai/ui/context-menu";
import { Icon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { Kbd } from "@nyte-ai/ui/kbd";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { Row } from "@nyte-ai/ui/row";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import type { Restyle } from "@nyte-ai/ui/styles/contracts";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { Toggle } from "@nyte-ai/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { MouseEvent, ReactElement } from "react";
import {
  chatDisplayTitle,
  formatTimeAgo,
  parseTimestampMs,
  taskStateForChat,
} from "../lib/format.ts";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { TaskMark } from "../shared/task-mark.tsx";
import type { TaskState } from "../shared/task-mark.tsx";
import { ProfileFooter } from "./profile-footer.tsx";
import { sidebarStyles as styles } from "./sidebar.stylex.ts";

const DEFAULT_DRAFT_TITLE = "New Chat";

const CONFIRMATIONS = {
  delete: {
    title: "Delete Chat",
    confirmLabel: "Delete Chat",
    description: "The chat disappears now. Undo from the notification before it closes.",
  },
  archive: {
    title: "Archive Working Chat",
    confirmLabel: "Archive Chat",
    description: "It keeps working in the archive. Restore it from the Archived filter.",
  },
} as const;

export type OpenChatIntent = "preview" | "permanent" | "background";

export interface SidebarDraft {
  readonly id: string;
  readonly title?: string;
  readonly updatedAt: number;
}

export interface SidebarFilterState {
  readonly archived: boolean;
  readonly unread: boolean;
  readonly working: boolean;
}

const DEFAULT_FILTERS: SidebarFilterState = {
  archived: false,
  unread: false,
  working: false,
};

export interface SidebarProps {
  readonly chats: readonly ChatsRow[];
  readonly drafts?: readonly SidebarDraft[];
  readonly selectedChatId?: IdChat;
  readonly activeDraftId?: string;
  readonly blockedChatIds?: ReadonlySet<IdChat>;
  readonly askByChatId?: ReadonlyMap<IdChat, string>;
  readonly pinnedChatIds?: ReadonlySet<IdChat>;
  readonly mac: boolean;
  readonly settingsOpen?: boolean;
  readonly customizeActive?: boolean;
  readonly onNewChat: () => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCustomize?: () => void;
  readonly onOpenSettings?: () => void;
  readonly onOpenFolder?: () => void;
  readonly onSelectChat: (chatId: IdChat, intent: OpenChatIntent) => void;
  readonly onSelectDraft?: (draftId: string) => void;
  readonly onDeleteDraft?: (draftId: string) => void;
  readonly onPinChat?: (chatId: IdChat, pinned: boolean) => void;
  readonly onArchiveChat?: (chatId: IdChat, archived: boolean) => void;
  readonly onDeleteChat?: (chatId: IdChat) => void;
  readonly onRenameChat?: (chatId: IdChat, title: string) => void;
  readonly onCheckForUpdates?: () => void;
  readonly onOpenExternal?: (url: string) => void;
}

export function normalizeChatTitle(draft: string): string {
  return draft.replaceAll(/\s+/gu, " ").trim();
}

export function filterSidebarChats(
  chats: readonly ChatsRow[],
  filters: SidebarFilterState,
  blockedChatIds?: ReadonlySet<IdChat>,
  pinnedChatIds?: ReadonlySet<IdChat>,
): readonly ChatsRow[] {
  const statusFiltered = filters.unread || filters.working;
  const visible = chats.filter((chat) => {
    if (chat.parent !== undefined) return false;
    if ((chat.archived === true) !== filters.archived) return false;
    if (!statusFiltered) return true;

    const mark = taskStateForChat(chat, blockedChatIds);
    const matchesUnread = filters.unread && chat.unread === true;
    const matchesWorking = filters.working && (mark === "working" || mark === "retrying");

    return matchesUnread || matchesWorking;
  });

  return visible.toSorted(
    (left, right) =>
      Number(pinnedChatIds?.has(right.id) === true) - Number(pinnedChatIds?.has(left.id) === true),
  );
}

function openIntentForClick(event: MouseEvent): OpenChatIntent {
  return event.button === 1 || ((event.metaKey || event.ctrlKey) && !event.shiftKey)
    ? "background"
    : "preview";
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
    </div>
  );
}

function ChatsSectionHeader({
  listId,
  filters,
  onFiltersChange,
  onOpenFolder,
}: {
  readonly listId: string;
  readonly filters: SidebarFilterState;
  readonly onFiltersChange: (next: SidebarFilterState) => void;
  readonly onOpenFolder?: () => void;
}): ReactElement {
  const filterActive = filters.archived || filters.unread || filters.working;

  return (
    <div {...props(styles.sectionHeader)}>
      <Collapsible.Trigger
        data-list-header=""
        aria-controls={listId}
        xstyle={[styles.sectionToggle, focus.ringInset]}
      >
        <span {...props(truncate, styles.sectionLabel)}>Chats</span>
        <Collapsible.Chevron xstyle={styles.sectionChevron} />
      </Collapsible.Trigger>
      <span {...props(styles.sectionControls)}>
        <Menu>
          <MenuTrigger
            render={
              <Toggle
                size="sm"
                iconOnly
                aria-label="Filter chats"
                pressed={filterActive}
                onPressedChange={() => undefined}
              >
                <Icon name="filters" size="sm" />
              </Toggle>
            }
          />
          <MenuContent side="bottom" align="start" xstyle={styles.filterPopup}>
            <MenuGroup>
              <div {...props(styles.filterGroupHeading)}>
                <MenuGroupLabel xstyle={styles.filterGroupLabel}>Filters</MenuGroupLabel>
                {filterActive && (
                  <MenuItem
                    layout="action"
                    closeOnClick={false}
                    onClick={() => onFiltersChange(DEFAULT_FILTERS)}
                  >
                    Reset
                  </MenuItem>
                )}
              </div>
              <MenuCheckboxItem
                checked={filters.unread}
                icon="inbox-empty"
                onCheckedChange={(unread) => onFiltersChange({ ...filters, unread })}
              >
                Unread
              </MenuCheckboxItem>
              <MenuCheckboxItem
                checked={filters.working}
                leading={<TaskMark state="working" />}
                onCheckedChange={(working) => onFiltersChange({ ...filters, working })}
              >
                Working
              </MenuCheckboxItem>
              <MenuCheckboxItem
                checked={filters.archived}
                icon="archive"
                onCheckedChange={(archived) => onFiltersChange({ ...filters, archived })}
              >
                Archived
              </MenuCheckboxItem>
            </MenuGroup>
          </MenuContent>
        </Menu>
        {onOpenFolder !== undefined && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="sm"
                  iconOnly
                  aria-label="Open folder"
                  onClick={onOpenFolder}
                  title={undefined}
                >
                  <Icon name="folder-add" size="sm" />
                </Button>
              }
            />
            <TooltipContent side="bottom" align="end">
              Open Workspace
            </TooltipContent>
          </Tooltip>
        )}
      </span>
    </div>
  );
}

function RowAge({
  at,
  now,
  xstyle,
}: {
  readonly at: number;
  readonly now: number;
  readonly xstyle?: Restyle<"Row.Meta">;
}): ReactElement {
  return (
    <Row.Meta xstyle={[styles.rowMeta, xstyle]}>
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
  readonly onSelect?: (draftId: string) => void;
  readonly onDelete?: (draftId: string) => void;
}): ReactElement {
  const title =
    draft.title !== undefined && draft.title.trim().length > 0
      ? draft.title.trim()
      : DEFAULT_DRAFT_TITLE;

  const row = (
    <Row
      selected={selected}
      revealActions={onDelete !== undefined}
      data-testid="draft-row"
      data-draft-id={draft.id}
      xstyle={[styles.rowSurface, styles.chatRow, styles.draftRow, selected && styles.rowSelected]}
    >
      {selected && <Row.Backdrop xstyle={styles.rowSelection} />}
      <Row.Primary
        title={`Draft: ${title}`}
        aria-current={selected ? "page" : undefined}
        onClick={() => onSelect?.(draft.id)}
      >
        <Row.Leading xstyle={styles.rowIcon}>
          <span role="img" aria-label="Draft" {...props(styles.draftDot)} />
        </Row.Leading>
        <Row.Label xstyle={onDelete !== undefined && styles.draftLabel}>{title}</Row.Label>
        <RowAge at={draft.updatedAt} now={now} xstyle={styles.draftMeta} />
      </Row.Primary>
      {onDelete !== undefined && (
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
      )}
    </Row>
  );

  if (onDelete === undefined) return row;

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

function ChatRow({
  chat,
  selected,
  pinned,
  mark,
  ask,
  now,
  onSelect,
  onPin,
  onArchive,
  onDelete,
  onRename,
}: {
  readonly chat: ChatsRow;
  readonly selected: boolean;
  readonly pinned: boolean;
  readonly mark: TaskState;
  readonly ask?: string;
  readonly now: number;
  readonly onSelect: (chatId: IdChat, intent: OpenChatIntent) => void;
  readonly onPin?: (chatId: IdChat, pinned: boolean) => void;
  readonly onArchive?: (chatId: IdChat, archived: boolean) => void;
  readonly onDelete?: (chatId: IdChat) => void;
  readonly onRename?: (chatId: IdChat, title: string) => void;
}): ReactElement {
  const title = chatDisplayTitle(chat);
  const unread = chat.unread === true;
  const archived = chat.archived === true;
  const updatedAt = parseTimestampMs(chat.updated_at);

  const [draftName, setDraftName] = useState<string | undefined>(undefined);
  const [confirmDialog] = useState(() => createConfirmHandle<keyof typeof CONFIRMATIONS>());
  const returnFocusRef = useRef<HTMLButtonElement>(null);

  const commitRename = (): void => {
    if (draftName === undefined) return;
    const normalized = normalizeChatTitle(draftName);
    setDraftName(undefined);
    if (normalized.length > 0 && normalized !== title) {
      onRename?.(chat.id, normalized);
    }
  };

  if (draftName !== undefined) {
    return (
      <Row data-testid="chat-row-rename" xstyle={[styles.rowSurface, styles.renameRow]}>
        <Row.Leading xstyle={styles.rowIcon}>
          <TaskMark state={mark} unread={unread} />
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
    if (archived || mark !== "working") {
      onArchive?.(chat.id, !archived);
    } else {
      confirmDialog.openWithPayload("archive");
    }
  };

  const actionCount = Number(onPin !== undefined) + Number(onArchive !== undefined);
  const labelActionStyle =
    actionCount === 2
      ? styles.chatLabel
      : actionCount === 1
        ? styles.chatLabelSingleAction
        : undefined;

  const titleLine = (
    <>
      <Row.Label xstyle={[styles.chatTitle, labelActionStyle]}>{title}</Row.Label>
      <RowAge at={updatedAt} now={now} />
    </>
  );

  const row = (
    <Row
      selected={selected}
      revealActions={actionCount > 0}
      data-testid="chat-row"
      data-chat-id={chat.id}
      xstyle={[
        styles.rowSurface,
        styles.chatRow,
        selected && [styles.rowSelected, styles.chatRowSelected],
        ask !== undefined && styles.chatRowAsk,
      ]}
    >
      {selected && <Row.Backdrop xstyle={styles.rowSelection} />}
      <Row.Primary
        ref={returnFocusRef}
        aria-current={selected ? "page" : undefined}
        onClick={(event) => onSelect(chat.id, openIntentForClick(event))}
        onDoubleClick={onRename !== undefined ? () => setDraftName(title) : undefined}
        onAuxClick={(event) => {
          if (event.button === 1) onSelect(chat.id, "background");
        }}
      >
        <Row.Leading xstyle={[styles.rowIcon, ask !== undefined && styles.rowIconAsk]}>
          <TaskMark state={mark} unread={unread} />
        </Row.Leading>
        {ask === undefined ? (
          titleLine
        ) : (
          <Row.Body>
            <span {...props(styles.chatTitleLine)}>{titleLine}</span>
            <Row.Description xstyle={styles.chatAsk}>{ask}</Row.Description>
          </Row.Body>
        )}
      </Row.Primary>
      {actionCount > 0 && (
        <Row.Actions
          placement="overlay"
          data-nyte-session-row-actions=""
          xstyle={[styles.rowActionsBesideMeta, ask !== undefined && styles.rowActionsAsk]}
        >
          {onPin !== undefined && (
            <Button
              size="sm"
              iconOnly
              icon={pinned ? "unpin" : "pin"}
              aria-label={`${pinned ? "Unpin" : "Pin"} ${title}`}
              title={pinned ? "Unpin" : "Pin"}
              onClick={() => onPin(chat.id, !pinned)}
            />
          )}
          {onArchive !== undefined && (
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
          )}
        </Row.Actions>
      )}
    </Row>
  );

  const hasMenu =
    onPin !== undefined ||
    onRename !== undefined ||
    onArchive !== undefined ||
    onDelete !== undefined;

  if (!hasMenu) return row;

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger render={row} />
        <ContextMenuContent aria-label={`Options for ${title}`}>
          {onPin !== undefined && (
            <MenuItem icon={pinned ? "unpin" : "pin"} onClick={() => onPin(chat.id, !pinned)}>
              {pinned ? "Unpin Chat" : "Pin Chat"}
            </MenuItem>
          )}
          {onRename !== undefined && (
            <MenuItem icon="pencil" onClick={() => setDraftName(title)}>
              Rename Chat…
            </MenuItem>
          )}
          {onArchive !== undefined && (
            <MenuItem icon={archived ? "unarchive" : "archive"} onClick={handleArchive}>
              {archived ? "Restore Chat" : "Archive Chat"}
            </MenuItem>
          )}
          {onDelete !== undefined && (
            <>
              {(onPin !== undefined || onRename !== undefined || onArchive !== undefined) && (
                <MenuSeparator />
              )}
              <MenuItem
                icon="trash"
                variant="danger"
                onClick={() => confirmDialog.openWithPayload("delete")}
              >
                Delete Chat…
              </MenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
      <ConfirmDialog handle={confirmDialog} finalFocus={returnFocusRef}>
        {(kind) => ({
          ...CONFIRMATIONS[kind],
          onConfirm: () => {
            confirmDialog.close();
            if (kind === "delete") onDelete?.(chat.id);
            else onArchive?.(chat.id, true);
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
  pinnedChatIds,
  mac,
  settingsOpen = false,
  customizeActive = false,
  onNewChat,
  onOpenSearch,
  onOpenCustomize,
  onOpenSettings,
  onOpenFolder,
  onSelectChat,
  onSelectDraft,
  onDeleteDraft,
  onPinChat,
  onArchiveChat,
  onDeleteChat,
  onRenameChat,
  onCheckForUpdates,
  onOpenExternal,
}: SidebarProps): ReactElement {
  const listId = useId();
  const [chatsExpanded, setChatsExpanded] = useState(true);
  const [filters, setFilters] = useState<SidebarFilterState>(DEFAULT_FILTERS);
  const now = useNowMinute();

  const filterActive = filters.archived || filters.unread || filters.working;
  const visibleDrafts = filterActive ? [] : drafts;
  const visibleChats = filterSidebarChats(chats, filters, blockedChatIds, pinnedChatIds);
  const draftListed =
    activeDraftId !== undefined && visibleDrafts.some((draft) => draft.id === activeDraftId);
  const newChatActive = activeDraftId !== undefined && !draftListed;

  return (
    <div {...props(styles.column)}>
      <PrimaryActions
        mac={mac}
        newChatActive={newChatActive}
        customizeActive={customizeActive}
        onNewChat={onNewChat}
        onOpenSearch={onOpenSearch}
        onOpenCustomize={onOpenCustomize}
        onOpenSettings={onOpenSettings}
      />

      <div data-nyte-scrollport {...props(styles.scroll)}>
        <section aria-label="Chats" {...props(styles.section)}>
          <Collapsible.Root
            open={chatsExpanded}
            onOpenChange={setChatsExpanded}
            data-list-group=""
            {...props(styles.section)}
          >
            <ChatsSectionHeader
              listId={listId}
              filters={filters}
              onFiltersChange={setFilters}
              onOpenFolder={onOpenFolder}
            />

            <Collapsible.Panel id={listId} {...props(styles.chatList)}>
              {visibleDrafts.map((draft) => (
                <DraftRow
                  key={draft.id}
                  draft={draft}
                  selected={draft.id === activeDraftId}
                  now={now}
                  onSelect={onSelectDraft}
                  onDelete={onDeleteDraft}
                />
              ))}

              {visibleChats.map((chat) => (
                <ChatRow
                  key={chat.id}
                  chat={chat}
                  selected={chat.id === selectedChatId && activeDraftId === undefined}
                  pinned={pinnedChatIds?.has(chat.id) === true}
                  mark={taskStateForChat(chat, blockedChatIds)}
                  ask={askByChatId?.get(chat.id)}
                  now={now}
                  onSelect={onSelectChat}
                  onPin={onPinChat}
                  onArchive={onArchiveChat}
                  onDelete={onDeleteChat}
                  onRename={onRenameChat}
                />
              ))}

              {visibleDrafts.length === 0 && visibleChats.length === 0 && (
                <>
                  <div role="status" {...props(text.base, styles.quiet)}>
                    {filterActive ? "No chats match these filters" : "No chats yet"}
                  </div>
                  {filterActive && (
                    <Row interactive xstyle={styles.clearFilters}>
                      <Row.Primary onClick={() => setFilters(DEFAULT_FILTERS)}>
                        <Row.Label>Clear Filters</Row.Label>
                      </Row.Primary>
                    </Row>
                  )}
                </>
              )}
            </Collapsible.Panel>
          </Collapsible.Root>
        </section>
      </div>

      <ProfileFooter
        mac={mac}
        settingsOpen={settingsOpen}
        onOpenSettings={onOpenSettings}
        onCheckForUpdates={onCheckForUpdates}
        onOpenExternal={onOpenExternal}
      />
    </div>
  );
}
