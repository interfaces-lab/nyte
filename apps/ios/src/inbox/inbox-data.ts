import { useEffect, useEffectEvent, useState } from "react";
import { AppState } from "react-native";
import type { ChatsRow, IdWorkspace } from "@nyte-ai/sdk/server";
import { useArchivedChats } from "@nyte-ai/sdk/react";
import { chatDisplayTitle, findWorkspace, folderBasename } from "@nyte-ai/sdk/view";
import type { ChatMarks } from "@nyte-ai/sdk/view";
import { useHostStatus } from "../computers/host-context.tsx";
import { projectName, useProjects } from "../composer/projects.ts";
import { useShown } from "../workspace/pane.ts";
import { tickWhileForeground } from "./inbox-clock.ts";
import { daySectionTitles, groupByDay } from "./inbox-sections.ts";
import { useChatMatches } from "./inbox-search.ts";
import type { InboxShow } from "./inbox-show.ts";
import { useServerFeeds } from "./server-feeds.tsx";
import { activityAt, chatMarks, updatedLabel } from "./sessions.ts";

const NO_FOLDER = "No folder";

export interface InboxFilter {
  readonly search: string;
  readonly project: IdWorkspace | undefined;
  readonly show: InboxShow;
  readonly seekMatches?: boolean;
}

/** Whether the server has more chats than the list shows: none, more to ask for, or a page on its way. */
export type Paging = "complete" | "more" | "loading";

/** What the Inbox shows under its status line. */
export type InboxContent =
  | { readonly kind: "loading" }
  | { readonly kind: "unreachable" }
  | { readonly kind: "empty" }
  | { readonly kind: "noMatches" }
  | { readonly kind: "nothingShown"; readonly show: Exclude<InboxShow, "all"> }
  | { readonly kind: "emptyProject"; readonly name: string; readonly active: boolean }
  | { readonly kind: "rows"; readonly rows: readonly ChatsRow[] };

export type Inbox = ReturnType<typeof useInbox>;

/**
 * The Inbox's chats as `chats.watch` follows them, marked the way the desktop sidebar marks them;
 * the archived ones and search matches come a page of `chats.list` at a time.
 */
export function useInbox(filter: InboxFilter) {
  const { search, project, show } = filter;
  const feeds = useServerFeeds();
  const folders = useProjects();
  const workspaces = folders.kind === "ready" ? folders.all : [];
  const watched = feeds.chats.status === "ready" ? feeds.chats.data : undefined;
  const { chats, marks } = useWatchedChats();
  const archived = useArchivedChats(
    feeds.connection,
    show === "archived",
    chats.map((row) => row.id).join(" "),
  );
  const matches = useChatMatches(feeds.connection, search);
  const { status, copy } = useHostStatus(watched !== undefined);
  const now = useInboxClock();
  const findChatWorkspace = (row: ChatsRow) => findWorkspace(row.folder, workspaces)?.id;
  const nameProject = (workspace: IdWorkspace | null) => {
    const found = workspaces.find((candidate) => candidate.id === workspace);

    return found === undefined ? NO_FOLDER : projectName(found);
  };
  const folderName = (row: ChatsRow) => {
    const found = findWorkspace(row.folder, workspaces);

    return found === undefined ? (folderBasename(row.folder) ?? NO_FOLDER) : projectName(found);
  };

  const needle = search.toLowerCase();
  const source =
    search !== ""
      ? (matches.rows ??
        chats.filter((row) => chatDisplayTitle(row).toLowerCase().includes(needle)))
      : show === "archived"
        ? archived.rows
        : watched === undefined
          ? undefined
          : chats;
  const paging: Paging =
    search !== ""
      ? matches.loading
        ? "loading"
        : matches.more
          ? "more"
          : "complete"
      : show === "archived"
        ? archived.rows === undefined
          ? "loading"
          : archived.more
            ? "more"
            : "complete"
        : watched === undefined || watched.limit < feeds.limit
          ? "loading"
          : watched.more === true
            ? "more"
            : "complete";
  const loadMore =
    search !== "" ? matches.loadMore : show === "archived" ? archived.loadMore : feeds.loadMore;

  const visible = (source ?? []).filter(
    (row) =>
      (project === undefined || findChatWorkspace(row) === project) &&
      (show !== "active" || marks(row) !== "done"),
  );
  const view = JSON.stringify([show, project, search]);
  const [pressed, setPressed] = useState<{ view: string; shown: number }>();
  const pageAddedNoVisibleRow = pressed?.view === view && visible.length <= pressed.shown;
  const seekingMatch =
    filter.seekMatches === true &&
    visible.length === 0 &&
    (show !== "all" || project !== undefined);
  const seek = paging === "more" && (pageAddedNoVisibleRow || seekingMatch);
  const seekMore = useEffectEvent(loadMore);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- a filter that shows nothing yet keeps asking the server for older chats until a row matches or none are left
  useEffect(() => {
    if (seek) seekMore();
  }, [seek, source?.length]);

  let content: InboxContent;
  if (copy.shown && !source?.length) content = { kind: "unreachable" };
  else if (source === undefined) content = { kind: "loading" };
  else if (visible.length) content = { kind: "rows", rows: visible };
  else if (!copy.shown && (paging === "loading" || seek)) content = { kind: "loading" };
  else if (search) content = { kind: "noMatches" };
  else if (project !== undefined) {
    content = { kind: "emptyProject", name: nameProject(project), active: show === "active" };
  } else if (show !== "all") content = { kind: "nothingShown", show };
  else content = { kind: "empty" };

  return {
    filter,
    content,
    paging,
    chats,
    marks,
    nameProject,
    folderName,
    projects: workspaces.map((workspace) => ({
      workspace: workspace.id,
      name: projectName(workspace),
    })),
    folders,
    status,
    copy,
    staleSince: feeds.awaySince,
    updated:
      status.kind === "offline" && feeds.awaySince !== undefined
        ? updatedLabel(feeds.awaySince, now)
        : undefined,
    now,
    showMore: () => {
      setPressed({ view, shown: visible.length });
      loadMore();
    },
  };
}

function useInboxClock(): number {
  const [now, setNow] = useState(() => Date.now());

  const shown = useShown();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the clock runs only while the Inbox is in front, as the top screen or as the sidebar
  useEffect(() => {
    if (!shown) return;

    return tickWhileForeground({ appState: AppState, tick: () => setNow(Date.now()) });
  }, [shown]);

  return now;
}

/**
 * The unarchived root chats `chats.watch` follows, pinned ones included, and the mark each row
 * shows, counting the subagents and jobs it started and what waits on the owner.
 */
export function useWatchedChats(): {
  readonly chats: readonly ChatsRow[];
  readonly marks: ChatMarks;
  readonly ready: boolean;
} {
  const { chats, activity } = useServerFeeds();
  const all = chats.status === "ready" ? withPinned(chats.data.chats, chats.data.pinned) : [];
  const records = activity.status === "ready" ? activity.data.records : [];

  return {
    chats: all.filter((row) => row.parent === undefined && row.archived !== true),
    marks: chatMarks(all, records),
    ready: chats.status === "ready",
  };
}

function withPinned(
  rows: readonly ChatsRow[],
  pinned: readonly ChatsRow[] | undefined,
): readonly ChatsRow[] {
  const listed = new Set(rows.map((row) => row.id));

  return [...rows, ...(pinned ?? []).filter((row) => !listed.has(row.id))];
}

type InboxItem =
  | { kind: "section"; key: string; title: string; count: number }
  | { kind: "session"; key: string; row: ChatsRow; last: boolean };

export function inboxItems({ content, filter, now, marks }: Inbox) {
  if (content.kind !== "rows") return [];
  const items: InboxItem[] = [];
  const section = (title: string, rows: readonly ChatsRow[]) => {
    if (!rows.length) return;
    items.push({ kind: "section", key: `section/${title}`, title, count: rows.length });
    rows.forEach((row, index) => {
      items.push({ kind: "session", key: row.id, row, last: index === rows.length - 1 });
    });
  };

  if (filter.show === "active") {
    const waiting: ChatsRow[] = [];
    const running: ChatsRow[] = [];
    for (const row of content.rows.toSorted((a, b) => activityAt(b) - activityAt(a))) {
      const mark = marks(row);
      if (mark === "waiting" || mark === "failed") waiting.push(row);
      else running.push(row);
    }
    section("Needs you", waiting);
    section("Running", running);
  } else {
    for (const group of groupByDay(content.rows, now)) {
      section(daySectionTitles[group.section], group.items);
    }
  }

  return items;
}
