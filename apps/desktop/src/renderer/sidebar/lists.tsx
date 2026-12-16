import { useNowMinute } from "../lib/use-now-minute.ts";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Button } from "@nyte-ai/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@nyte-ai/ui/context-menu";
import { Icon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { MenuItem, MenuSeparator } from "@nyte-ai/ui/menu";
import { Row } from "@nyte-ai/ui/row";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { TaskMark } from "../shared/task-mark.tsx";
import { preferences } from "./sidebar-view.ts";
import { usePersisted } from "../lib/persisted.ts";
import { sidebarStyles as styles } from "./sidebar.stylex.ts";
import {
  useChatListContext,
  useSelectedChatId,
  useDrafts,
  useFill,
  useFlatList,
  useListedChats,
  useListReveal,
  useShowDrafts,
} from "./hooks.ts";
import type { ListDraft } from "./hooks.ts";
import {
  clearSessionFilters,
  COLLAPSED_SESSION_LIMIT,
  deriveShelf,
  folderView,
  hasSessionFilters,
  SESSION_PAGE_SIZE,
  sessionPage,
} from "@nyte-ai/sdk/view";
import type {
  ListedChat,
  SessionPlace,
  SessionShelf,
  SessionViewGroup,
  ShelfHold,
} from "@nyte-ai/sdk/view";

type SessionInfo = ChatsRow;

type ChatDraft = ListDraft;

function withoutDrafted<T>(
  rows: readonly T[],
  drafts: readonly ChatDraft[],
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
    const sessions = group.sessions.slice(0, room);
    room -= sessions.length;

    if (sessions.length > 0) kept.push({ ...group, sessions });
  }

  return kept;
}

function EmptyList({ filtered }: { readonly filtered: boolean }): ReactElement {
  const view = usePersisted(preferences.sidebarView);

  return (
    <>
      <div role="status" {...props(text.base, styles.quiet)}>
        {filtered ? "No chats match these filters" : "No chats yet"}
      </div>
      {filtered && (
        <Row interactive xstyle={styles.showMore}>
          <Row.Primary onClick={() => preferences.sidebarView.set(clearSessionFilters(view))}>
            Clear Filters
          </Row.Primary>
        </Row>
      )}
    </>
  );
}

function ShowMore({
  listId,
  count,
  onClick,
}: {
  readonly listId: string;
  readonly count: number | undefined;
  readonly onClick: () => void;
}): ReactElement {
  return (
    <Row interactive xstyle={styles.showMore}>
      <Row.Primary aria-expanded={false} aria-controls={listId} onClick={onClick}>
        {count === undefined ? "Show More" : `Show ${count} More`}
      </Row.Primary>
    </Row>
  );
}

function Drafts({
  drafts,
  activeDraftId,
}: {
  readonly drafts: readonly ChatDraft[];
  readonly activeDraftId: string | undefined;
}): ReactElement {
  const { renderDraft } = useChatListContext();

  return <>{drafts.map((draft) => renderDraft(draft, draft.id === activeDraftId))}</>;
}

export function ListedRows({ rows }: { readonly rows: readonly ListedChat[] }): ReactElement {
  const showUpdated = usePersisted(preferences.sidebarView).show.includes("updated");
  const { renderChat } = useChatListContext();

  return <>{rows.map(({ session }) => renderChat(session, showUpdated))}</>;
}

function pageNext(next: number, room: boolean): number | undefined {
  return next === 0 && room ? undefined : next;
}

export function ChatsList({
  listId,
  hold,
}: {
  readonly listId: string;
  readonly hold: ShelfHold | undefined;
}): ReactElement | null {
  const listed = useListedChats();
  const view = usePersisted(preferences.sidebarView);
  const reveal = useListReveal();
  const { marks, more, loadMore } = useChatListContext();
  const selectedChatId = useSelectedChatId();
  const { drafts: openDrafts, activeDraftId } = useDrafts();
  const [openShelves, setOpenShelves] = useState<ReadonlySet<SessionShelf>>(() => new Set());
  const drafts = useShowDrafts() ? openDrafts : [];
  const shown = listed ?? [];
  const live = shown.filter(({ session }) => marks(session) !== "done").length;
  const wanted = live + COLLAPSED_SESSION_LIMIT + reveal.revealed("chats");

  useFill(view.grouping === "inbox" || wanted + SESSION_PAGE_SIZE >= shown.length);

  if (listed === undefined && drafts.length === 0) return null;
  const rows = withoutDrafted(listed ?? [], drafts, (row) => row.session.id);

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
      rows.filter(({ session }) => deriveShelf(session, marks, hold) === shelf);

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
            members.findIndex(({ session }) => session.id === selectedChatId),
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
          {(page.next > 0 || (capped && more)) && (
            <ShowMore
              listId={panelId}
              count={pageNext(page.next, capped && more)}
              onClick={() => {
                if (page.next === 0) loadMore();
                reveal.reveal(shelf, page.revealed, panelId, visible.length);
              }}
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
          <div {...props(text.base, styles.quiet)}>Nothing new</div>
        )}
        {shelfPanel("working", "Working", <TaskMark state="working" />, false)}
        {shelfPanel("done", "Done", <Icon name="inbox-checked" size="sm" />, true)}
        {shelfPanel("archived", "Archived", <Icon name="archive" size="sm" />, true)}
      </div>
    );
  }

  const page = sessionPage(
    rows.length,
    live + COLLAPSED_SESSION_LIMIT,
    reveal.revealed("chats"),
    rows.findIndex(({ session }) => session.id === selectedChatId),
  );

  const visible = rows.slice(0, page.visible);

  return (
    <div id={listId} {...props(styles.section)}>
      {lead}
      <ListedRows rows={visible} />
      {(page.next > 0 || more) && (
        <ShowMore
          listId={listId}
          count={pageNext(page.next, more)}
          onClick={() => {
            if (page.next === 0) loadMore();
            reveal.reveal("chats", page.revealed, listId, visible.length + drafts.length);
          }}
        />
      )}
    </div>
  );
}

export function FolderList({
  listId,
  place,
  sessions,
  open,
  stored,
}: {
  readonly listId: string;
  readonly place: SessionPlace;
  readonly sessions: readonly SessionInfo[] | undefined;
  readonly open: boolean;
  /** How many chats the server keeps in this folder, when it says. */
  readonly stored?: number;
}): ReactElement | null {
  const view = usePersisted(preferences.sidebarView);
  const reveal = useListReveal();
  const { marks: chats, more: serverMore, loadMore } = useChatListContext();
  const selectedChatId = useSelectedChatId();
  const { drafts: openDrafts, activeDraftId } = useDrafts();

  const drafts = useShowDrafts() && open ? openDrafts : [];

  const now = useNowMinute();
  const key = `local:${place.workspace ?? "home"}`;
  const held = (sessions ?? []).filter((session) => session.archived !== true).length;
  const more = serverMore && stored !== undefined && stored > held;

  useFill(more && COLLAPSED_SESSION_LIMIT + reveal.revealed(key) + SESSION_PAGE_SIZE >= held);

  if (sessions === undefined && drafts.length === 0) return null;

  const groups =
    sessions === undefined
      ? []
      : folderView(
          withoutDrafted(sessions, drafts, (session) => session.id),
          view,
          now,
          chats,
        );

  const listed = groups.flatMap((group) => group.sessions);
  const selected = listed.findIndex((session) => session.id === selectedChatId);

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
      {sessions !== undefined && drafts.length + listed.length === 0 && (
        <EmptyList filtered={hasSessionFilters(view)} />
      )}
      {visibleGroups.map((group) => (
        <div key={group.key} {...props(styles.section)}>
          {group.label !== undefined && (
            <div {...props(text.xs, styles.sessionGroupLabel)}>{group.label}</div>
          )}
          <ListedRows rows={group.sessions.map((session) => ({ place, session }))} />
        </div>
      ))}
      {(page.next > 0 || more) && (
        <ShowMore
          listId={listId}
          count={pageNext(page.next, more)}
          onClick={() => {
            if (page.next === 0) loadMore();
            reveal.reveal(key, page.revealed, listId, page.visible);
          }}
        />
      )}
    </div>
  );
}

export function PinnedSection(): ReactElement | null {
  const flat = useFlatList();
  const listed = useListedChats();
  const rows = flat ? [] : (listed ?? []).filter(({ session }) => session.pinned === true);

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

export interface WorkspaceArrange {
  readonly pinned: boolean;
  readonly onPin: (pinned: boolean) => void;
  readonly onRename: (name: string) => void;
  /** Absent for the first workspace among the pinned, or among the others. */
  readonly onMoveUp: (() => void) | undefined;
  readonly onMoveDown: (() => void) | undefined;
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
  arrange,
  retained,
  children,
}: {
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
  /** Pin, rename and move a workspace the owner added; Home has none of these. */
  readonly arrange?: WorkspaceArrange;
  readonly retained?: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  const [draftName, setDraftName] = useState<string | undefined>(undefined);
  const returnFocusRef = useRef<HTMLButtonElement>(null);

  const commitRename = (): void => {
    if (draftName === undefined) return;
    const normalized = draftName.replaceAll(/\s+/gu, " ").trim();
    setDraftName(undefined);
    if (normalized.length > 0 && normalized !== name) arrange?.onRename(normalized);
  };

  const menuItems = (
    <>
      <MenuItem
        icon="new-chat-folder"
        disabled={onNewChat === undefined}
        onClick={() => onNewChat?.()}
      >
        New Chat
      </MenuItem>
      {arrange !== undefined && (
        <>
          <MenuItem
            icon={arrange.pinned ? "unpin" : "pin"}
            onClick={() => arrange.onPin(!arrange.pinned)}
          >
            {arrange.pinned ? "Unpin Folder" : "Pin Folder"}
          </MenuItem>
          <MenuItem icon="pencil" onClick={() => setDraftName(name)}>
            Rename Folder…
          </MenuItem>
          <MenuItem
            icon="arrow-up"
            disabled={arrange.onMoveUp === undefined}
            onClick={() => arrange.onMoveUp?.()}
          >
            Move Up
          </MenuItem>
          <MenuItem
            icon="arrow-down"
            disabled={arrange.onMoveDown === undefined}
            onClick={() => arrange.onMoveDown?.()}
          >
            Move Down
          </MenuItem>
        </>
      )}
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

  const row =
    draftName !== undefined ? (
      <Row xstyle={[styles.rowSurface, styles.renameRow]}>
        <Row.Leading xstyle={styles.rowIcon}>
          <Icon name="folder" size="sm" />
        </Row.Leading>
        <Row.Label>
          <Input
            aria-label={`Rename ${name}`}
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
    ) : (
      <Row
        revealActions
        xstyle={[styles.rowSurface, styles.workspaceRow, !available && styles.workspaceUnavailable]}
      >
        <Row.Primary
          ref={returnFocusRef}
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
          {arrange?.pinned === true && (
            <span aria-label="Pinned" {...props(styles.workspacePin)}>
              <Icon name="pin" size="xs" />
            </span>
          )}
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
