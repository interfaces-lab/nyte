import type { ChatsRow } from "@nyte-ai/sdk/server";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Button } from "@nyte-ai/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@nyte-ai/ui/context-menu";
import { Icon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { MenuItem, MenuSeparator } from "@nyte-ai/ui/menu";
import { Row } from "@nyte-ai/ui/row";
import { ScrollArea } from "@nyte-ai/ui/scroll-area";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { preferences } from "./sidebar-view.ts";
import { composes } from "../lib/composing.ts";
import { confirmations } from "../lib/confirmations.ts";
import { usePersisted } from "../lib/persisted.ts";
import { sidebarStyles as styles } from "../chrome/sidebar.stylex.ts";
import {
  useChatListContext,
  useFill,
  useFlatList,
  useListedStatus,
  useListReveal,
  useShowDrafts,
} from "./hooks.ts";
import { STATUS_LABELS } from "./filter.tsx";
import type { SidebarDraft } from "./sidebar.tsx";
import {
  clearSessionFilters,
  COLLAPSED_SESSION_LIMIT,
  folderView,
  hasSessionFilters,
  SESSION_PAGE_SIZE,
  sessionPage,
} from "@nyte-ai/sdk/view";
import type {
  ChatStatus,
  ListedChat,
  SessionPlace,
  SessionViewGroup,
  TaskState,
} from "@nyte-ai/sdk/view";

type SessionInfo = ChatsRow;

const SETTLED_LIMIT = 10;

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

export function ArchivedFailure({ onRetry }: { readonly onRetry: () => void }): ReactElement {
  return (
    <>
      <div role="status" {...props(text.base, styles.quiet)}>
        Couldn't load archived chats
      </div>
      <Row interactive xstyle={styles.showMore}>
        <Row.Primary onClick={onRetry}>Try Again</Row.Primary>
      </Row>
    </>
  );
}

function EmptyList({
  filtered,
  pinned = false,
}: {
  readonly filtered: boolean;
  readonly pinned?: boolean;
}): ReactElement {
  const view = usePersisted(preferences.sidebarView);

  return (
    <>
      <div role="status" {...props(text.base, styles.quiet)}>
        {filtered
          ? "No chats match these filters"
          : pinned
            ? "All chats are pinned"
            : "No chats yet"}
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
  readonly drafts: readonly SidebarDraft[];
  readonly activeDraftId: string | undefined;
}): ReactElement {
  const { renderDraft } = useChatListContext();

  return <>{drafts.map((draft) => renderDraft(draft, draft.id === activeDraftId))}</>;
}

export function ListedRows({
  rows,
  projects = false,
}: {
  readonly rows: readonly ListedChat[];
  readonly projects?: boolean;
}): ReactElement {
  const showUpdated = usePersisted(preferences.sidebarView).show.includes("updated");
  const { entries, renderChat } = useChatListContext();
  const projectName = (place: SessionPlace): string =>
    entries.flatMap((entry) =>
      entry.kind === "workspace" && entry.id === place.workspace ? [entry.name] : [],
    )[0] ?? "Home";

  return (
    <>
      {rows.map(({ place, session }) =>
        renderChat(session, {
          showUpdated,
          ...(projects ? { project: projectName(place) } : {}),
        }),
      )}
    </>
  );
}

function pageNext(next: number, room: boolean): number | undefined {
  return next === 0 && room ? undefined : next;
}

export function ChatsList({ listId }: { readonly listId: string }): ReactElement {
  const view = usePersisted(preferences.sidebarView);
  const reveal = useListReveal();
  const {
    listed,
    marks,
    more,
    loadMore,
    selectedChatId,
    drafts: openDrafts,
    activeDraftId,
  } = useChatListContext();
  const drafts = useShowDrafts() ? openDrafts : [];
  const live = listed.filter(({ session }) => marks(session) !== "done").length;
  const wanted = live + COLLAPSED_SESSION_LIMIT + reveal.revealed("chats");

  useFill(wanted + SESSION_PAGE_SIZE >= listed.length);

  const rows = listed.filter(({ session }) => !drafts.some((draft) => draft.chat === session.id));

  const page = sessionPage(
    rows.length,
    live + COLLAPSED_SESSION_LIMIT,
    reveal.revealed("chats"),
    rows.findIndex(({ session }) => session.id === selectedChatId),
  );

  const visible = rows.slice(0, page.visible);

  return (
    <div id={listId} {...props(styles.section)}>
      {rows.length === 0 && drafts.length === 0 && hasSessionFilters(view) && (
        <EmptyList filtered />
      )}
      <Drafts drafts={drafts} activeDraftId={activeDraftId} />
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

const LIVE_STATUSES = ["needs-you", "working", "stopped"] as const satisfies readonly ChatStatus[];

function urgency(mark: TaskState): number {
  return mark === "waiting" || mark === "failed" ? 0 : 1;
}

export function StatusList({ listId }: { readonly listId: string }): ReactElement {
  const view = usePersisted(preferences.sidebarView);
  const { listed, marks, drafts: openDrafts, activeDraftId } = useChatListContext();
  const rowStatus = useListedStatus();
  const drafts = useShowDrafts() ? openDrafts : [];
  const rows = listed.filter(({ session }) => !drafts.some((draft) => draft.chat === session.id));

  useFill(true);

  const groups = LIVE_STATUSES.flatMap((status) => {
    const members = rows
      .filter(({ session }) => rowStatus(session) === status)
      .toSorted((left, right) => urgency(marks(left.session)) - urgency(marks(right.session)));

    return members.length === 0 ? [] : [{ status, members }];
  });

  return (
    <div id={listId} {...props(styles.statusGroups)}>
      {drafts.length > 0 && (
        <div {...props(styles.section)}>
          <Drafts drafts={drafts} activeDraftId={activeDraftId} />
        </div>
      )}
      {groups.length === 0 &&
        drafts.length === 0 &&
        (hasSessionFilters(view) && rows.length === 0 ? (
          <EmptyList filtered />
        ) : (
          <div role="status" {...props(text.base, styles.quiet)}>
            Nothing needs you
          </div>
        ))}
      {groups.map(({ status, members }) => (
        <section key={status} aria-label={STATUS_LABELS[status]} {...props(styles.section)}>
          <div {...props(text.xs, styles.statusLabel)}>
            {STATUS_LABELS[status]}
            <span {...props(styles.count)}>{members.length}</span>
          </div>
          <ListedRows rows={members} projects />
        </section>
      ))}
    </div>
  );
}

export function SettledSection(): ReactElement | null {
  const panelId = useId();
  const open = usePersisted(preferences.settledOpen);
  const reveal = useListReveal();
  const { listed, more, selectedChatId } = useChatListContext();
  const rowStatus = useListedStatus();
  const members = listed.filter(({ session }) => rowStatus(session) === "settled");

  if (members.length === 0) return null;

  const page = sessionPage(
    members.length,
    SETTLED_LIMIT,
    reveal.revealed("settled"),
    members.findIndex(({ session }) => session.id === selectedChatId),
  );

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={preferences.settledOpen.set}
      render={<section aria-label={STATUS_LABELS.settled} />}
      xstyle={[styles.settled, hairline.blockStart]}
    >
      <Collapsible.Trigger xstyle={[text.base, styles.settledHead, focus.ringInset]}>
        <span {...props(styles.rowIcon, styles.settledChevron)}>
          <Collapsible.Chevron />
        </span>
        {STATUS_LABELS.settled}
        <span {...props(text.xs, styles.count)}>
          {members.length}
          {more && "+"}
        </span>
      </Collapsible.Trigger>
      <Collapsible.Panel
        id={panelId}
        animated={false}
        hiddenUntilFound={false}
        xstyle={styles.settledPanel}
      >
        <ScrollArea gutter="none" xstyle={styles.settledList}>
          <ListedRows rows={members.slice(0, page.visible)} />
          {page.next > 0 && (
            <ShowMore
              listId={panelId}
              count={page.next}
              onClick={() => reveal.reveal("settled", page.revealed, panelId, page.visible)}
            />
          )}
        </ScrollArea>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

function Fold({
  folded,
  children,
}: {
  readonly folded: boolean;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div data-folded={folded ? "" : undefined} {...props(styles.fold, folded && styles.folded)}>
      {children}
    </div>
  );
}

export function FolderList({
  listId,
  place,
  sessions,
  expanded,
  stored,
}: {
  readonly listId: string;
  readonly place: SessionPlace;
  readonly sessions: readonly SessionInfo[] | undefined;
  readonly expanded: boolean;
  readonly stored?: number;
}): ReactElement | null {
  const view = usePersisted(preferences.sidebarView);
  const reveal = useListReveal();
  const {
    marks: chats,
    settling,
    more: serverMore,
    loadMore,
    selectedChatId,
    drafts: openDrafts,
    draftWorkspace,
    activeDraftId,
  } = useChatListContext();

  const shownDrafts = useShowDrafts() ? openDrafts : [];
  const drafts = shownDrafts.filter((draft) => draftWorkspace(draft) === place.workspace);

  const key = `local:${place.workspace ?? "home"}`;
  const held = (sessions ?? []).filter((session) => session.archived !== true).length;
  const home = place.workspace === null;
  const more = serverMore && (home || view.archived || (stored !== undefined && stored > held));

  useFill(
    !home && more && COLLAPSED_SESSION_LIMIT + reveal.revealed(key) + SESSION_PAGE_SIZE >= held,
  );

  if (sessions === undefined && drafts.length === 0) return null;

  const groups =
    sessions === undefined
      ? []
      : folderView(
          sessions.filter((session) => !shownDrafts.some((draft) => draft.chat === session.id)),
          view,
          settling,
          chats,
        );

  const listed = groups.flatMap((group) => group.sessions);
  const selected = listed.findIndex((session) => session.id === selectedChatId);

  const page = sessionPage(listed.length, COLLAPSED_SESSION_LIMIT, reveal.revealed(key), selected);

  const visibleGroups = groupsWithin(groups, page.visible);

  return (
    <div id={listId} {...props(styles.folder)}>
      {drafts.length > 0 && (
        <Fold folded={!expanded}>
          <Drafts drafts={drafts} activeDraftId={activeDraftId} />
        </Fold>
      )}
      {sessions !== undefined && drafts.length + listed.length === 0 && !more && (
        <Fold folded={!expanded}>
          <EmptyList
            filtered={hasSessionFilters(view)}
            pinned={sessions.some((session) => session.pinned === true)}
          />
        </Fold>
      )}
      {visibleGroups.map((group) => (
        <div key={group.key} {...props(styles.folder)}>
          {group.label !== undefined && (
            <Fold folded={!expanded}>
              <div {...props(text.xs, styles.sessionGroupLabel)}>{group.label}</div>
            </Fold>
          )}
          {group.sessions.map((session) => (
            <Fold key={session.id} folded={!expanded && session.id !== selectedChatId}>
              <ListedRows rows={[{ place, session }]} />
            </Fold>
          ))}
        </div>
      ))}
      {(page.next > 0 || more) && (
        <Fold folded={!expanded}>
          <ShowMore
            listId={listId}
            count={pageNext(page.next, more)}
            onClick={() => {
              if (page.next === 0) loadMore();
              reveal.reveal(key, page.revealed, listId, drafts.length + page.visible);
            }}
          />
        </Fold>
      )}
    </div>
  );
}

export function PinnedSection(): ReactElement | null {
  const flat = useFlatList();
  const { listed } = useChatListContext();
  const rows = flat ? [] : listed.filter(({ session }) => session.pinned === true);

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
  onHide,
  arrange,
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
  readonly onRemove?: () => void;
  readonly onHide?: () => void;
  readonly arrange?: WorkspaceArrange;
  readonly children: ReactNode;
}): ReactElement {
  const [draftName, setDraftName] = useState<string | undefined>(undefined);
  const confirmRemove = usePersisted(confirmations.removeFolder);
  const returnFocusRef = useRef<HTMLButtonElement>(null);
  const contentId = useId();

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
      {onHide !== undefined && (
        <MenuItem icon="eye" onClick={onHide}>
          {`Hide ${name}`}
        </MenuItem>
      )}
      {onRemove !== undefined && (
        <MenuItem icon="trash" variant="danger" onClick={onRemove}>
          {confirmRemove ? "Remove Folder…" : "Remove Folder"}
        </MenuItem>
      )}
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
              if (composes(event.nativeEvent)) return;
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
              aria-controls={contentId}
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
      {...props(styles.folder)}
    >
      <ContextMenu>
        <ContextMenuTrigger render={row} />
        <ContextMenuContent aria-label={`Options for ${name}`}>{menuItems}</ContextMenuContent>
      </ContextMenu>
      <div id={contentId} {...props(styles.folder)}>
        {children}
      </div>
    </Collapsible.Root>
  );
}
