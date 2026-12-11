import type { ChatsRow } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@nyte-ai/ui/context-menu";
import { Icon } from "@nyte-ai/ui/icon";
import { MenuItem, MenuSeparator } from "@nyte-ai/ui/menu";
import { Row } from "@nyte-ai/ui/row";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { TaskMark } from "../components/task-mark.tsx";
import { taskStateForChat } from "../feeds/types.ts";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { chatListStyles as styles } from "./chat-list.stylex.ts";
import { useRequiredChatListContext } from "./context.ts";
import type { SidebarDraftItem } from "./context.ts";
import { DraftRow, SessionRow } from "./rows.tsx";
import {
  chatPinned,
  clearSessionFilters,
  COLLAPSED_SESSION_LIMIT,
  deriveShelf,
  folderView,
  hasSessionFilters,
  normalizeFolderPath,
  sessionPage,
} from "./session-view.ts";
import type {
  ListedChat,
  SessionPlace,
  SessionShelf,
  SessionViewGroup,
  ShelfHold,
} from "./session-view.ts";

function withoutDrafted<T>(
  rows: readonly T[],
  drafts: readonly SidebarDraftItem[],
  id: (row: T) => string,
): readonly T[] {
  if (drafts.length === 0) return rows;
  const drafted = new Set(drafts.map((draft) => draft.id));

  return rows.filter((row) => !drafted.has(id(row)));
}

function groupsWithin(
  groups: readonly SessionViewGroup[],
  limit: number,
): readonly SessionViewGroup[] {
  const kept: SessionViewGroup[] = [];
  let room = limit;

  for (const group of groups) {
    if (room <= 0) break;
    const chats = group.chats.slice(0, room);
    room -= chats.length;

    if (chats.length > 0) kept.push({ ...group, chats });
  }

  return kept;
}

function EmptyList({ filtered }: { readonly filtered: boolean }): ReactElement {
  const { view, setView } = useRequiredChatListContext();

  return (
    <>
      <div {...props(text.base, styles.quiet, styles.sessionQuiet)}>
        {filtered ? "No chats match these filters" : "No chats yet"}
      </div>
      {filtered && (
        <Row interactive xstyle={styles.showMore}>
          <Row.Primary onClick={() => setView(clearSessionFilters(view))}>
            Clear Filters
          </Row.Primary>
        </Row>
      )}
    </>
  );
}

export function OlderChats({ onClick }: { readonly onClick: () => void }): ReactElement {
  return (
    <Row interactive xstyle={styles.showMore}>
      <Row.Primary onClick={onClick}>Load older chats</Row.Primary>
    </Row>
  );
}

function ShowMore({
  listId,
  count,
  onClick,
}: {
  readonly listId: string;
  readonly count: number;
  readonly onClick: () => void;
}): ReactElement {
  return (
    <Row interactive xstyle={styles.showMore}>
      <Row.Primary aria-expanded={false} aria-controls={listId} onClick={onClick}>
        Show {count} More
      </Row.Primary>
    </Row>
  );
}

function Drafts({
  drafts,
  activeDraftId,
}: {
  readonly drafts: readonly SidebarDraftItem[];
  readonly activeDraftId: string | undefined;
}): ReactElement {
  return (
    <>
      {drafts.map((draft) => (
        <DraftRow key={draft.id} draft={draft} selected={draft.id === activeDraftId} />
      ))}
    </>
  );
}

export function ListedRows({ rows }: { readonly rows: readonly ListedChat[] }): ReactElement {
  const { selectedChatId, view, unavailableWorkspacePaths } = useRequiredChatListContext();
  const showUpdated = view.show.includes("updated");

  return (
    <>
      {rows.map(({ chat }) => {
        const folder = normalizeFolderPath(chat.folder);
        const unreachable = folder !== null && unavailableWorkspacePaths.has(folder);

        return (
          <SessionRow
            key={chat.id}
            chat={chat}
            selected={chat.id === selectedChatId}
            unreachable={unreachable}
            showUpdated={showUpdated}
          />
        );
      })}
    </>
  );
}

export function ChatsList({
  listId,
  hold,
}: {
  readonly listId: string;
  readonly hold: ShelfHold | undefined;
}): ReactElement | null {
  const {
    listed,
    loadOlder,
    view,
    reveal,
    viewContext,
    selectedChatId,
    drafts: openDrafts,
    activeDraftId,
    showDrafts,
  } = useRequiredChatListContext();
  const [openShelves, setOpenShelves] = useState<ReadonlySet<SessionShelf>>(() => new Set());
  const drafts = showDrafts ? openDrafts : [];

  if (listed === undefined && drafts.length === 0) return null;
  const rows = withoutDrafted(listed ?? [], drafts, (row) => row.chat.id);

  const lead = (
    <>
      {rows.length === 0 && drafts.length === 0 && hasSessionFilters(view) && (
        <EmptyList filtered />
      )}
      <Drafts drafts={drafts} activeDraftId={activeDraftId} />
    </>
  );

  if (view.grouping === "inbox") {
    const shelved = (shelf: SessionShelf): readonly ListedChat[] =>
      rows.filter(({ chat }) => deriveShelf(chat, viewContext, hold) === shelf);

    const inbox = shelved("inbox");

    const shelfPanel = (
      shelf: Exclude<SessionShelf, "inbox">,
      label: string,
      leading: ReactNode,
      capped: boolean,
    ): ReactElement | null => {
      const members = shelved(shelf);

      if (members.length === 0) return null;
      const panelId = `${listId}-${shelf}`;
      const open = openShelves.has(shelf);

      const page = capped
        ? sessionPage(
            members.length,
            COLLAPSED_SESSION_LIMIT,
            reveal.revealed(shelf),
            members.findIndex(({ chat }) => chat.id === selectedChatId),
          )
        : { visible: members.length, next: 0, revealed: 0 };

      const visible = members.slice(0, page.visible);

      return (
        <Shelf
          label={label}
          count={members.length}
          leading={leading}
          panelId={panelId}
          open={open}
          onOpenChange={(next) =>
            setOpenShelves((current) => {
              const shelves = new Set(current);

              if (next) shelves.add(shelf);
              else shelves.delete(shelf);

              return shelves;
            })
          }
        >
          <ListedRows rows={visible} />
          {page.next > 0 && (
            <ShowMore
              listId={panelId}
              count={page.next}
              onClick={() => reveal.reveal(shelf, page.revealed, panelId, visible.length)}
            />
          )}
        </Shelf>
      );
    };

    return (
      <div id={listId} {...props(styles.section)}>
        {lead}
        <ListedRows rows={inbox} />
        {inbox.length === 0 && drafts.length === 0 && rows.length > 0 && (
          <div {...props(text.base, styles.quiet, styles.sessionQuiet)}>Nothing new</div>
        )}
        {shelfPanel("working", "Working", <TaskMark state="working" />, false)}
        {shelfPanel("done", "Done", <Icon name="inbox-checked" size="sm" />, true)}
        {shelfPanel("archived", "Archived", <Icon name="archive" size="sm" />, true)}
        {loadOlder && <OlderChats onClick={loadOlder} />}
      </div>
    );
  }

  const live = rows.filter(
    ({ chat }) => taskStateForChat(chat, viewContext.blockedChatIds) !== "done",
  ).length;

  const page = sessionPage(
    rows.length,
    live + COLLAPSED_SESSION_LIMIT,
    reveal.revealed("chats"),
    rows.findIndex(({ chat }) => chat.id === selectedChatId),
  );

  const visible = rows.slice(0, page.visible);

  return (
    <div id={listId} {...props(styles.section)}>
      {lead}
      <ListedRows rows={visible} />
      {page.next === 0 && loadOlder && (
        <OlderChats
          onClick={() => {
            reveal.reveal("chats", page.revealed, listId, visible.length + drafts.length);
            loadOlder();
          }}
        />
      )}
      {page.next > 0 && (
        <ShowMore
          listId={listId}
          count={page.next}
          onClick={() =>
            reveal.reveal("chats", page.revealed, listId, visible.length + drafts.length)
          }
        />
      )}
    </div>
  );
}

export function FolderList({
  listId,
  place,
  chats,
  open,
}: {
  readonly listId: string;
  readonly place: SessionPlace;
  readonly chats: readonly ChatsRow[] | undefined;
  readonly open: boolean;
}): ReactElement | null {
  const {
    view,
    reveal,
    viewContext,
    selectedChatId,
    drafts: openDrafts,
    activeDraftId,
    showDrafts,
  } = useRequiredChatListContext();

  const normalizedPlace = normalizeFolderPath(place.path);

  const drafts = showDrafts
    ? openDrafts.filter((draft) =>
        draft.folder === undefined ? open : normalizeFolderPath(draft.folder) === normalizedPlace,
      )
    : [];

  const now = useNowMinute();

  if (chats === undefined && drafts.length === 0) return null;

  const groups =
    chats === undefined
      ? []
      : folderView(
          withoutDrafted(chats, drafts, (chat) => chat.id),
          view,
          now,
          viewContext,
        );

  const listed = groups.flatMap((group) => group.chats);
  const selected = listed.findIndex((chat) => chat.id === selectedChatId);
  const key = `local:${place.workspace ?? "home"}`;

  const page = sessionPage(
    drafts.length + listed.length,
    COLLAPSED_SESSION_LIMIT,
    reveal.revealed(key),
    selected === -1 ? -1 : drafts.length + selected,
  );

  const visibleDrafts = drafts.slice(0, page.visible);
  const visibleGroups = groupsWithin(groups, page.visible - visibleDrafts.length);

  return (
    <div id={listId} {...props(styles.section)}>
      {visibleDrafts.length > 0 && (
        <div {...props(styles.section)}>
          {view.grouping === "status" && (
            <div {...props(text.xs, styles.sessionGroupLabel)}>Draft</div>
          )}
          <Drafts drafts={visibleDrafts} activeDraftId={activeDraftId} />
        </div>
      )}
      {chats !== undefined && drafts.length + listed.length === 0 && (
        <EmptyList filtered={hasSessionFilters(view)} />
      )}
      {visibleGroups.map((group) => (
        <div key={group.key} {...props(styles.section)}>
          {group.label !== undefined && (
            <div {...props(text.xs, styles.sessionGroupLabel)}>{group.label}</div>
          )}
          <ListedRows rows={group.chats.map((chat) => ({ place, chat }))} />
        </div>
      ))}
      {page.next > 0 && (
        <ShowMore
          listId={listId}
          count={page.next}
          onClick={() => reveal.reveal(key, page.revealed, listId, page.visible)}
        />
      )}
    </div>
  );
}

export function PinnedSection(): ReactElement | null {
  const { flat, listed, viewContext } = useRequiredChatListContext();
  const rows = flat ? [] : (listed ?? []).filter(({ chat }) => chatPinned(chat, viewContext));

  if (rows.length === 0) return null;

  return (
    <section aria-label="Pinned" {...props(styles.section)}>
      <div {...props(styles.sectionHeader, styles.sectionTitle)}>
        <span {...props(truncate, styles.sectionLabel)}>Pinned</span>
      </div>
      <ListedRows rows={rows} />
    </section>
  );
}

export interface WorkspaceRowProps {
  readonly name: string;
  readonly path: string;
  readonly available: boolean;
  readonly unavailableDetail?: string;
  readonly active: boolean;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly onNewChat: (() => void) | undefined;
  readonly onMarkAllRead?: () => void;
  readonly onArchiveAll: (() => void) | undefined;
  readonly onRemove: () => void;
  readonly retained?: ReactNode;
  readonly children: ReactNode;
}

export function WorkspaceRow({
  name,
  path,
  available,
  unavailableDetail = "folder unavailable, saved chats are still available",
  active,
  expanded,
  onExpandedChange,
  onNewChat,
  onMarkAllRead,
  onArchiveAll,
  onRemove,
  retained,
  children,
}: WorkspaceRowProps): ReactElement {
  const menuItems = (
    <>
      <MenuItem
        icon="new-chat-folder"
        disabled={onNewChat === undefined}
        onClick={() => onNewChat?.()}
      >
        New Chat
      </MenuItem>
      {onMarkAllRead !== undefined && (
        <MenuItem icon="eye" onClick={onMarkAllRead}>
          Mark All as Read
        </MenuItem>
      )}
      {onArchiveAll !== undefined && (
        <MenuItem icon="archive" onClick={onArchiveAll}>
          Archive All Chats…
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem icon="trash" variant="danger" onClick={onRemove}>
        Remove
      </MenuItem>
    </>
  );

  const row = (
    <Row
      revealActions
      xstyle={[styles.rowSurface, styles.workspaceRow, !available && styles.workspaceUnavailable]}
    >
      <Row.Primary
        xstyle={styles.workspacePrimary}
        render={
          <Collapsible.Trigger
            variant="plain"
            data-list-header=""
            title={available ? path : `${path} (${unavailableDetail})`}
            aria-current={active ? "location" : undefined}
          />
        }
      >
        <Row.Leading xstyle={styles.rowIcon}>
          <span {...props(styles.workspaceGlyph)}>
            <span {...props(styles.workspaceFolder)}>
              <Icon name={expanded ? "folder-open" : "folder"} size="sm" />
            </span>
            <span {...props(styles.workspaceChevron, expanded && styles.workspaceChevronOpen)}>
              <Icon name="chevron-down" size="xs" />
            </span>
          </span>
        </Row.Leading>
        <Row.Label>{name}</Row.Label>
      </Row.Primary>
      <Row.Actions placement="overlay">
        <Button
          size="sm"
          iconOnly
          icon="new-chat-folder"
          aria-label={`New Chat in ${name}`}
          disabled={onNewChat === undefined}
          onClick={onNewChat}
        />
      </Row.Actions>
    </Row>
  );

  return (
    <Collapsible.Root
      open={expanded}
      onOpenChange={onExpandedChange}
      data-list-group=""
      {...props(styles.section)}
    >
      <ContextMenu>
        <ContextMenuTrigger render={row} />
        <ContextMenuContent aria-label={`Options for ${name}`}>{menuItems}</ContextMenuContent>
      </ContextMenu>
      <Collapsible.Panel {...props(styles.sessionList)}>{children}</Collapsible.Panel>
      {retained}
    </Collapsible.Root>
  );
}

function Shelf({
  label,
  count,
  leading,
  panelId,
  open,
  onOpenChange,
  children,
}: {
  readonly label: string;
  readonly count: number;
  readonly leading: ReactNode;
  readonly panelId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Collapsible.Root
      open={open}
      onOpenChange={onOpenChange}
      data-list-group=""
      xstyle={styles.section}
    >
      <Collapsible.Trigger
        variant="plain"
        data-list-header=""
        aria-controls={panelId}
        xstyle={[text.base, styles.shelf, focus.ringInset]}
      >
        <span {...props(styles.rowIcon, styles.shelfLeading)}>{leading}</span>
        <span {...props(truncate, styles.shelfLabel)}>{label}</span>
        <span {...props(text.xs, styles.shelfCount)}>{count}</span>
        <Collapsible.Chevron xstyle={styles.shelfChevron} />
      </Collapsible.Trigger>
      <Collapsible.Panel id={panelId} hiddenUntilFound={false} xstyle={styles.shelfPanel}>
        {children}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
