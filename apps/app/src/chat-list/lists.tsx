import { useNowMinute } from "../lib/use-now-minute.ts";
import type { SessionInfo } from "@nyte-ai/sdk";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Button } from "@nyte-ai/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@nyte-ai/ui/context-menu";
import { Icon } from "@nyte-ai/ui/icon";
import { MenuItem, MenuSeparator } from "@nyte-ai/ui/menu";
import { Row } from "@nyte-ai/ui/row";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { chatMark, useChats } from "../chats/index.ts";
import { TaskMark } from "../components/task-mark.tsx";
import { coordinatedProject, useProjects } from "../data/projects.ts";
import { useWorkspaces } from "../data/workspaces.ts";
import type { ChatDraft } from "../panes/session-view-state.ts";
import { preferences, useSetting } from "../preferences/index.ts";
import { openProjectDialog } from "../projects/project-dialog.tsx";
import { shellActions, useStagePage } from "../tabs/shell-state.ts";
import { useChatWindow } from "../window/index.ts";
import { DraftRow, SessionRow } from "./rows.tsx";
import { chatListStyles as styles } from "./chat-list.stylex.ts";
import {
  useSelectedChatId,
  useDrafts,
  useFlatList,
  useListedChats,
  useListReveal,
  usePaneChat,
  useShowDrafts,
} from "./hooks.ts";
import {
  clearSessionFilters,
  COLLAPSED_SESSION_LIMIT,
  deriveShelf,
  folderView,
  hasSessionFilters,
  sessionPage,
} from "./session-view.ts";
import type { ListedChat, SessionPlace, SessionViewGroup, ShelfHold } from "./session-view.ts";
import type { SessionShelf } from "../preferences/session-view.ts";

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
  const view = useSetting(preferences.sidebarView);

  if (!filtered) {
    return <div {...props(text.base, styles.quiet, styles.sessionQuiet)}>No chats yet</div>;
  }

  return (
    <>
      <div {...props(text.base, styles.quiet, styles.sessionQuiet)}>
        No chats match these filters
      </div>
      <Row
        variant="nav"
        xstyle={styles.showMore}
        onClick={() => preferences.sidebarView.set(clearSessionFilters(view))}
      >
        Clear Filters
      </Row>
    </>
  );
}

function AddRow({
  label,
  onClick,
}: {
  readonly label: string;
  readonly onClick: () => void;
}): ReactElement {
  return (
    <Row variant="nav" xstyle={styles.navRow} onClick={onClick}>
      <Row.Leading xstyle={styles.navLeading}>
        <Icon name="plus" size="sm" />
      </Row.Leading>
      <Row.Label>{label}</Row.Label>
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
    <Row
      variant="nav"
      aria-expanded={false}
      aria-controls={listId}
      xstyle={styles.showMore}
      onClick={onClick}
    >
      Show {count} More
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
  return (
    <>
      {drafts.map((draft) => (
        <DraftRow key={draft.id} draft={draft} selected={draft.id === activeDraftId} />
      ))}
    </>
  );
}

export function ListedRows({ rows }: { readonly rows: readonly ListedChat[] }): ReactElement {
  const selectedChatId = useSelectedChatId();
  const showUpdated = useSetting(preferences.sidebarView).show.includes("updated");
  const workspaces = useWorkspaces();

  const unavailable = new Set(
    (workspaces.data ?? []).flatMap((workspace) => (workspace.available ? [] : [workspace.id])),
  );

  return (
    <>
      {rows.map(({ session }) => (
        <SessionRow
          key={session.id}
          session={session}
          selected={session.id === selectedChatId}
          unreachable={session.workspace !== null && unavailable.has(session.workspace)}
          showUpdated={showUpdated}
        />
      ))}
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
  const listed = useListedChats();
  const view = useSetting(preferences.sidebarView);
  const reveal = useListReveal();
  const chats = useChats((directory) => directory);
  const unread = useChatWindow((snapshot) => snapshot.unread);
  const selectedChatId = useSelectedChatId();
  const { drafts: openDrafts, activeDraftId } = useDrafts();
  const [openShelves, setOpenShelves] = useState<ReadonlySet<SessionShelf>>(() => new Set());
  const drafts = useShowDrafts() ? openDrafts : [];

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
      rows.filter(({ session }) => deriveShelf(session, chats, unread, hold) === shelf);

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
      </div>
    );
  }

  const live = rows.filter(({ session }) => chatMark(session, chats) !== "done").length;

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
  sessions,
  open,
}: {
  readonly listId: string;
  readonly place: SessionPlace;
  readonly sessions: readonly SessionInfo[] | undefined;
  readonly open: boolean;
}): ReactElement | null {
  const view = useSetting(preferences.sidebarView);
  const reveal = useListReveal();
  const chats = useChats((directory) => directory);
  const unread = useChatWindow((snapshot) => snapshot.unread);
  const selectedChatId = useSelectedChatId();
  const { drafts: openDrafts, activeDraftId } = useDrafts();

  const drafts = useShowDrafts()
    ? openDrafts.filter((draft) =>
        draft.folder === undefined ? open : draft.folder === place.path,
      )
    : [];

  const now = useNowMinute();

  if (sessions === undefined && drafts.length === 0) return null;

  const groups =
    sessions === undefined
      ? []
      : folderView(
          withoutDrafted(sessions, drafts, (session) => session.id),
          view,
          now,
          chats,
          unread,
        );

  const listed = groups.flatMap((group) => group.sessions);
  const selected = listed.findIndex((session) => session.id === selectedChatId);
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
  const flat = useFlatList();
  const listed = useListedChats();
  const rows = flat ? [] : (listed ?? []).filter(({ session }) => session.pinned);

  if (rows.length === 0) return null;

  return (
    <section aria-label="Pinned" {...props(styles.section)}>
      <div {...props(styles.sectionHeader, styles.sectionTitle)}>
        <span {...props(styles.sectionLabel)}>Pinned</span>
      </div>
      <ListedRows rows={rows} />
    </section>
  );
}

export function ProjectsSection(): ReactElement | null {
  const shown = useSetting(preferences.projects);
  const projects = useProjects();
  const page = useStagePage();
  const selectedChatId = useSelectedChatId();
  const paneChat = usePaneChat();

  if (!shown) return null;

  const selected =
    page?.kind === "project"
      ? page.projectId
      : selectedChatId === undefined || paneChat === undefined
        ? undefined
        : coordinatedProject(paneChat);

  return (
    <section aria-label="Projects" {...props(styles.section)}>
      <div {...props(styles.sectionHeader, styles.sectionTitle)}>
        <span {...props(styles.sectionLabel)}>Projects</span>
      </div>
      {projects.map((project) => (
        <Row
          key={project.id}
          interactive
          revealActions
          xstyle={[
            styles.rowSurface,
            styles.workspaceRow,
            project.id === selected && styles.rowSelected,
          ]}
        >
          {project.id === selected && <Row.Backdrop xstyle={styles.sessionSelection} />}
          <Row.Primary
            xstyle={styles.workspacePrimary}
            aria-current={project.id === selected ? "page" : undefined}
            onClick={() => shellActions.openProject(project.id)}
          >
            <Row.Leading xstyle={styles.rowIcon}>
              <Icon name="layers" size="sm" />
            </Row.Leading>
            <Row.Label>{project.name}</Row.Label>
          </Row.Primary>
          <Row.Actions placement="overlay">
            <Button
              size="sm"
              variant="plain"
              iconOnly
              icon="settings"
              aria-label={`${project.name} Settings`}
              onClick={() => openProjectDialog(project.id)}
            />
          </Row.Actions>
        </Row>
      ))}
      <AddRow label="New Project" onClick={() => openProjectDialog(null)} />
    </section>
  );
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
  readonly retained?: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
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
            data-sidebar-header=""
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
      data-sidebar-group=""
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
      data-sidebar-group=""
      xstyle={styles.section}
    >
      <Collapsible.Trigger
        variant="plain"
        data-sidebar-header=""
        aria-controls={panelId}
        xstyle={[text.base, styles.shelf, focus.ringInset]}
      >
        <span {...props(styles.rowIcon, styles.shelfLeading)}>{leading}</span>
        <span {...props(styles.shelfLabel)}>{label}</span>
        <span {...props(text.xs, styles.shelfCount)}>{count}</span>
        <Collapsible.Chevron xstyle={styles.shelfChevron} />
      </Collapsible.Trigger>
      <Collapsible.Panel id={panelId} hiddenUntilFound={false} xstyle={styles.shelfPanel}>
        {children}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
