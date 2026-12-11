import { useDraggable } from "@dnd-kit/core";
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { ConfirmDialog, createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { Button } from "@nyte-ai/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@nyte-ai/ui/context-menu";
import { Icon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { MenuItem } from "@nyte-ai/ui/menu";
import { Row } from "@nyte-ai/ui/row";
import { intent } from "@nyte-ai/ui/surface-theme";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { MouseEvent, ReactElement } from "react";
import { chatCardEntryFromRow, ChatCardTrigger } from "../components/chat-card.tsx";
import { ChatMenuItems } from "../components/chat-menu.tsx";
import { TaskMark } from "../components/task-mark.tsx";
import type { TaskState } from "../components/task-mark.tsx";
import { chatDisplayTitle, taskStateForChat } from "../feeds/types.ts";
import { formatTimeAgo } from "../lib/format.ts";
import { useDebouncedValue } from "../lib/use-debounced-value.ts";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { draftPreviewText } from "../references/message-references.ts";
import { chatListStyles as styles } from "./chat-list.stylex.ts";
import { useChatListContext } from "./context.ts";
import type { OpenIntent, SidebarDraftItem } from "./context.ts";
import { chatArchived, chatPinned, chatRunning, chatUnread, chatUpdatedAtMs } from "./session-view.ts";

const NEW_CHAT_TITLE = "New Chat";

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

function TimeAgo({ timestamp }: { readonly timestamp: number }): string {
  return formatTimeAgo(timestamp, useNowMinute());
}

function openIntent(event: MouseEvent): OpenIntent {
  return event.button === 1 || ((event.metaKey || event.ctrlKey) && !event.shiftKey)
    ? "background"
    : "preview";
}

export interface DraftRowProps {
  readonly draft: SidebarDraftItem;
  readonly selected: boolean;
  readonly onSelect?: (draftId: string) => void;
  readonly onDelete?: (draftId: string) => void;
}

export function DraftRow({ draft, selected, onSelect, onDelete }: DraftRowProps): ReactElement {
  const ctx = useChatListContext();
  const handleSelect = onSelect ?? ctx?.onSelectDraft;
  const handleDelete = onDelete ?? ctx?.onDeleteDraft;
  const preview = draftPreviewText(useDebouncedValue(draft.text, 100));
  const starting = draft.starting === true;

  const remove = (): void => {
    handleDelete?.(draft.id);
  };

  const row = (
    <Row
      selected={selected}
      revealActions
      data-testid="draft-row"
      data-draft-id={draft.id}
      xstyle={[
        styles.rowSurface,
        styles.sessionRow,
        !starting && styles.draftRow,
        selected && styles.rowSelected,
      ]}
    >
      {selected && <Row.Backdrop xstyle={styles.sessionSelection} />}
      <Row.Primary
        title={starting ? preview : `Draft: ${preview}`}
        aria-current={selected ? "page" : undefined}
        onClick={() => handleSelect?.(draft.id)}
      >
        <Row.Leading xstyle={styles.rowIcon}>
          {starting ? (
            <TaskMark state="working" />
          ) : (
            <span role="img" aria-label="Draft" {...props(styles.draftDot)} />
          )}
        </Row.Leading>
        <Row.Label xstyle={starting ? styles.sessionLabel : styles.draftLabel}>
          {NEW_CHAT_TITLE}
        </Row.Label>
        <Row.Meta xstyle={styles.rowMeta}>
          <TimeAgo timestamp={draft.updatedAt} />
        </Row.Meta>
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
          aria-label={`Delete Draft: ${preview}`}
          onClick={remove}
        />
      </Row.Actions>
    </Row>
  );

  return (
    <ContextMenu>
      <ContextMenuTrigger render={row} />
      <ContextMenuContent aria-label={`Options for draft: ${preview}`}>
        <MenuItem icon="trash" variant="danger" onClick={remove}>
          Delete Draft
        </MenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

export interface SessionRowProps {
  readonly chat: ChatsRow;
  readonly selected: boolean;
  readonly unreachable: boolean;
  readonly showUpdated: boolean;
  readonly pinned?: boolean;
  readonly mark?: TaskState;
  readonly unread?: boolean;
  readonly ask?: string;
  readonly draggable?: boolean;
  readonly strip?: boolean;
  readonly onSelect?: (chatId: IdChat, intent: OpenIntent) => void;
  readonly onPin?: (chatId: IdChat, pinned: boolean) => void;
  readonly onRename?: (chatId: IdChat, title: string) => void;
  readonly onFork?: (chatId: IdChat) => void;
  readonly onMarkRead?: (chatId: IdChat) => void;
  readonly onOpenBeside?: (chatId: IdChat) => void;
  readonly onArchive?: (chatId: IdChat, archived: boolean) => void;
  readonly onDelete?: (chatId: IdChat) => void;
  readonly onWarm?: (chatId: IdChat) => void;
}

export function SessionRow({
  chat,
  selected,
  unreachable,
  showUpdated,
  pinned,
  mark,
  unread,
  ask,
  draggable,
  strip,
  onSelect,
  onPin,
  onRename,
  onFork,
  onMarkRead,
  onOpenBeside,
  onArchive,
  onDelete,
  onWarm,
}: SessionRowProps): ReactElement {
  const ctx = useChatListContext();
  const resolvedMark = mark ?? taskStateForChat(chat, ctx?.viewContext.blockedChatIds);
  const resolvedUnread = unread ?? chatUnread(chat);
  const resolvedPinned = pinned ?? chatPinned(chat, ctx?.viewContext);
  const resolvedAsk = ask ?? ctx?.askByChatId?.get(chat.id);
  const resolvedDraggable = draggable ?? ctx?.draggable ?? true;
  const resolvedStrip = strip ?? ctx?.strip ?? false;
  const resolvedSelect = onSelect ?? ctx?.onSelectChat;
  const resolvedPin = onPin ?? ctx?.onPinChat;
  const resolvedRename = onRename ?? ctx?.onRenameChat;
  const resolvedFork = onFork ?? ctx?.onForkChat;
  const resolvedMarkRead =
    onMarkRead ?? (ctx?.onMarkRead !== undefined ? (id: IdChat) => ctx.onMarkRead?.([id]) : undefined);
  const resolvedOpenBeside = onOpenBeside ?? ctx?.onOpenBeside;
  const resolvedArchive = onArchive ?? ctx?.onArchiveChat;
  const resolvedDelete = onDelete ?? ctx?.onDeleteChat;
  const resolvedWarm = onWarm ?? ctx?.onWarmChat;

  return (
    <SessionRowView
      chat={chat}
      selected={selected}
      draggable={resolvedDraggable}
      strip={resolvedStrip}
      unreachable={unreachable}
      showUpdated={showUpdated}
      pinned={resolvedPinned}
      mark={resolvedMark}
      unread={resolvedUnread}
      ask={resolvedAsk}
      onSelect={resolvedSelect}
      onPin={resolvedPin}
      onRename={resolvedRename}
      onFork={resolvedFork}
      onMarkRead={resolvedMarkRead}
      onOpenBeside={resolvedOpenBeside}
      onArchive={resolvedArchive}
      onDelete={resolvedDelete}
      onWarm={resolvedWarm}
    />
  );
}

export function normalizeChatTitle(draft: string): string {
  return draft.replaceAll(/\s+/gu, " ").trim();
}

export interface SessionRowViewProps {
  readonly chat: ChatsRow;
  readonly selected: boolean;
  readonly draggable: boolean;
  readonly strip?: boolean;
  readonly unreachable: boolean;
  readonly showUpdated: boolean;
  readonly pinned: boolean;
  readonly mark: TaskState;
  readonly unread: boolean;
  readonly ask: string | undefined;
  readonly initialRename?: boolean;
  readonly onSelect?: (chatId: IdChat, intent: OpenIntent) => void;
  readonly onPin?: (chatId: IdChat, pinned: boolean) => void;
  readonly onRename?: (chatId: IdChat, title: string) => void;
  readonly onFork?: (chatId: IdChat) => void;
  readonly onMarkRead?: (chatId: IdChat) => void;
  readonly onOpenBeside?: (chatId: IdChat) => void;
  readonly onArchive?: (chatId: IdChat, archived: boolean) => void;
  readonly onDelete?: (chatId: IdChat) => void;
  readonly onWarm?: (chatId: IdChat) => void;
}

export function SessionRowView({
  chat,
  selected,
  draggable,
  strip = false,
  unreachable,
  showUpdated,
  pinned,
  mark,
  unread,
  ask,
  initialRename = false,
  onSelect,
  onPin,
  onRename,
  onFork,
  onMarkRead,
  onOpenBeside,
  onArchive,
  onDelete,
  onWarm,
}: SessionRowViewProps): ReactElement {
  const title = chatDisplayTitle(chat);
  const archived = chatArchived(chat);
  const running = chatRunning(chat);

  const [draftName, setDraftName] = useState<string | undefined>(
    initialRename ? title : undefined,
  );
  const [confirmDialog] = useState(() => createConfirmHandle<keyof typeof CONFIRMATIONS>());
  const returnFocus = useRef<HTMLButtonElement>(null);

  const handleOpen = (intentKind: OpenIntent): void => {
    onSelect?.(chat.id, intentKind);
  };

  const handlePin = (): void => {
    onPin?.(chat.id, !pinned);
  };

  const handleArchive = (): void => {
    if (archived || !running) {
      onArchive?.(chat.id, !archived);
    } else {
      confirmDialog.openWithPayload("archive");
    }
  };

  const warming = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const { isDragging, listeners, setNodeRef } = useDraggable({
    id: `session:${chat.id}`,
    data: { kind: "session", chatId: chat.id, title },
    disabled: !draggable,
  });

  const cancelWarm = (): void => {
    clearTimeout(warming.current);
    warming.current = undefined;
  };

  const warm = (): void => {
    cancelWarm();

    if (!selected) onWarm?.(chat.id);
  };

  useMountEffect(() => cancelWarm);

  const commitRename = (): void => {
    if (draftName === undefined) return;
    const name = normalizeChatTitle(draftName);
    setDraftName(undefined);

    if (name !== "" && name !== title) onRename?.(chat.id, name);
  };

  if (draftName !== undefined) {
    return (
      <Row data-testid="chat-row-rename" xstyle={[styles.rowSurface, styles.sessionRenameRow]}>
        <Row.Leading xstyle={styles.rowIcon}>
          <TaskMark state={mark} unread={unread} />
        </Row.Leading>
        <Row.Label>
          <Input
            aria-label={`Rename ${title}`}
            autoFocus
            xstyle={styles.sessionRenameInput}
            value={draftName}
            onFocus={(event) => event.currentTarget.select()}
            onValueChange={setDraftName}
            onBlur={commitRename}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== "Escape") return;

              if (event.key === "Enter") commitRename();

              if (event.key === "Escape") setDraftName(undefined);

              requestAnimationFrame(() => returnFocus.current?.focus());
            }}
          />
        </Row.Label>
      </Row>
    );
  }

  const menuItems = (
    <ChatMenuItems
      chat={chat}
      title={title}
      pinned={pinned}
      unread={unread}
      handlers={{
        ...(onPin !== undefined ? { onPin: handlePin } : {}),
        onRename: () => setDraftName(title),
        ...(onFork !== undefined ? { onFork: () => onFork(chat.id) } : {}),
        onMarkRead: () => onMarkRead?.(chat.id),
        ...(onOpenBeside !== undefined ? { onOpenBeside: () => onOpenBeside(chat.id) } : {}),
        onArchive: handleArchive,
        onDelete: () => confirmDialog.openWithPayload("delete"),
      }}
    />
  );

  const titleLine = (
    <>
      <Row.Label xstyle={[styles.sessionLabel, unread && styles.unreadLabel]}>{title}</Row.Label>
      {showUpdated && (
        <Row.Meta xstyle={styles.rowMeta}>
          <TimeAgo timestamp={chatUpdatedAtMs(chat)} />
        </Row.Meta>
      )}
    </>
  );

  const row = (
    <Row
      render={<div ref={setNodeRef} />}
      selected={selected}
      revealActions
      data-testid="chat-row"
      data-chat-id={chat.id}
      xstyle={[
        styles.rowSurface,
        styles.sessionRow,
        selected && styles.rowSelected,
        isDragging && styles.rowDragging,
        ask !== undefined && styles.sessionRowAsk,
      ]}
    >
      {selected && <Row.Backdrop xstyle={styles.sessionSelection} />}
      <ChatCardTrigger
        card={{ label: title, chats: [chatCardEntryFromRow(chat)] }}
        render={
          <Row.Primary
            ref={returnFocus}
            xstyle={unreachable && styles.sessionUnreachable}
            aria-current={selected ? "page" : undefined}
            onClick={(event) => handleOpen(openIntent(event))}
            onDoubleClick={() => setDraftName(title)}
            onPointerEnter={() => {
              cancelWarm();
              warming.current = setTimeout(warm, 50);
            }}
            onPointerLeave={cancelWarm}
            onPointerDownCapture={warm}
            onAuxClick={(event) => {
              if (event.button === 1 && strip) handleOpen("background");
            }}
            {...(draggable ? listeners : undefined)}
          />
        }
      >
        <Row.Leading xstyle={[styles.rowIcon, ask !== undefined && styles.rowIconAsk]}>
          <TaskMark state={mark} unread={unread} />
        </Row.Leading>
        {ask === undefined ? (
          titleLine
        ) : (
          <Row.Body>
            <span {...props(styles.sessionTitleLine)}>{titleLine}</span>
            <Row.Description
              xstyle={[mark === "failed" ? intent.danger : intent.warning, styles.sessionAsk]}
            >
              {ask}
            </Row.Description>
          </Row.Body>
        )}
      </ChatCardTrigger>
      <Row.Actions
        placement="overlay"
        data-nyte-session-row-actions=""
        xstyle={[
          showUpdated && styles.rowActionsBesideMeta,
          ask !== undefined && styles.rowActionsAsk,
        ]}
      >
        <Button
          size="sm"
          iconOnly
          icon={pinned ? "unpin" : "pin"}
          aria-label={`${pinned ? "Unpin" : "Pin"} ${title}`}
          title={pinned ? "Unpin" : "Pin"}
          onClick={handlePin}
        />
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
        <ContextMenuContent aria-label={`Options for ${title}`}>{menuItems}</ContextMenuContent>
      </ContextMenu>
      <ConfirmDialog handle={confirmDialog} finalFocus={returnFocus}>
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
