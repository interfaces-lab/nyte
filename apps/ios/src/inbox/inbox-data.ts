import { useIsFocused } from "expo-router";
import { useEffect, useEffectEvent, useState } from "react";
import { AppState } from "react-native";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { ChatsRow, IdWorkspace, Params } from "@nyte-ai/sdk/server";
import {
  chatDisplayTitle,
  findWorkspace,
  folderBasename,
  parseTimestampMs,
} from "@nyte-ai/sdk/view";
import type { ChatMarks } from "@nyte-ai/sdk/view";
import { useHostPresentation, useHostStatus } from "../computers/host-context.tsx";
import { awaitingHost } from "../computers/host-status.ts";
import { projectName, useProjects } from "../composer/projects.ts";
import type { InboxShow } from "./inbox-show.ts";
import { useServerFeeds } from "./server-feeds.tsx";
import { activityAt, chatMarks, updatedLabel } from "./sessions.ts";

const NO_FOLDER = "No folder";

const TICK_MS = 10_000;

export interface InboxFilter {
  readonly search: string;
  readonly project: IdWorkspace | undefined;
  readonly show: InboxShow;
  readonly seekMatches?: boolean;
}

export type Paging = "complete" | "more" | "loading" | "retry";

/** What the Inbox shows under its status line. */
export type InboxContent =
  | { readonly kind: "loading" }
  | { readonly kind: "unreachable" }
  | { readonly kind: "failed"; readonly retry: () => void }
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
  const watched = feeds.shownChats;
  const { chats, marks } = useWatchedChats();
  const request: Params<"chats.list"> | undefined = search
    ? { query: search }
    : show === "archived"
      ? { archived: true }
      : undefined;
  const pages = useInfiniteQuery({
    queryKey: ["chats.list", request],
    enabled: request !== undefined,
    initialPageParam: request ?? {},
    queryFn: ({ pageParam, signal }) => feeds.connection.call("chats.list", pageParam, { signal }),
    getNextPageParam(page) {
      const last = page.chats.at(-1);
      return page.more && last
        ? { ...request, before: { sequence: last.sequence, chat: last.id } }
        : undefined;
    },
    select: ({ pages }) => pages.flatMap((page) => page.chats),
    retry: false,
  });
  const members =
    show === "archived"
      ? chats
          .map((row) => row.id)
          .sort()
          .join()
      : undefined;
  const { refetch } = pages;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- A different device can move chats into or out of the unwatched archive.
  useEffect(() => {
    if (members !== undefined) void refetch({ cancelRefetch: false });
  }, [members, refetch]);

  const { status, copy } = useHostStatus(feeds.chats.status === "ready");
  const staleSince = useHostPresentation((shown) => shown.since);
  const now = useInboxClock();
  const findChatWorkspace = (row: ChatsRow) =>
    findWorkspace(row.project ?? row.folder, workspaces)?.id;
  const nameProject = (workspace: IdWorkspace | null) => {
    const found = workspaces.find((candidate) => candidate.id === workspace);

    return found === undefined ? NO_FOLDER : projectName(found);
  };
  const folderName = (row: ChatsRow) => {
    const found = findWorkspace(row.project ?? row.folder, workspaces);

    return found === undefined
      ? (folderBasename(row.project ?? row.folder) ?? NO_FOLDER)
      : projectName(found);
  };

  const needle = search.toLowerCase();
  const source =
    request === undefined
      ? watched && chats
      : (pages.data ??
        (search
          ? chats.filter((row) => chatDisplayTitle(row).toLowerCase().includes(needle))
          : undefined));
  const loading =
    request === undefined
      ? !watched || watched.limit < feeds.limit
      : pages.isPending || pages.isFetchingNextPage;
  const more = request === undefined ? watched?.more : pages.hasNextPage;
  const paging: Paging = loading ? "loading" : pages.isError ? "retry" : more ? "more" : "complete";

  const visible = (source ?? []).filter(
    (row) =>
      (project === undefined || findChatWorkspace(row) === project) &&
      (show !== "active" || marks(row) !== "done"),
  );
  const view = JSON.stringify([show, project]);
  const [pressed, setPressed] = useState<{ view: string; shown: number }>();
  const pageAddedNoVisibleRow = pressed?.view === view && visible.length <= pressed.shown;
  const seekingMatch =
    filter.seekMatches === true &&
    visible.length === 0 &&
    (show !== "all" || project !== undefined);
  const seek = !request && paging === "more" && (pageAddedNoVisibleRow || seekingMatch);
  const seekMore = useEffectEvent(feeds.loadMore);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- a filter that shows nothing yet keeps asking the server for older chats until a row matches or none are left
  useEffect(() => {
    if (seek) seekMore();
  }, [seek, source?.length]);

  let content: InboxContent;
  const lost = !awaitingHost(status);
  if (lost && !source?.length) content = { kind: "unreachable" };
  else if (pages.isError && !visible.length) {
    content = { kind: "failed", retry: () => void refetch() };
  } else if (source === undefined) content = { kind: "loading" };
  else if (visible.length) content = { kind: "rows", rows: visible };
  else if (!lost && (paging === "loading" || seek)) content = { kind: "loading" };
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
    staleSince,
    updated:
      status.kind === "offline" && staleSince !== undefined
        ? updatedLabel(staleSince, now)
        : undefined,
    now,
    showMore: () => {
      if (request) {
        if (pages.isError && !pages.isFetchNextPageError) void refetch();
        else void pages.fetchNextPage();
      } else {
        setPressed({ view, shown: visible.length });
        feeds.loadMore();
      }
    },
  };
}

function useInboxClock(): number {
  const [now, setNow] = useState(() => Date.now());

  const shown = useIsFocused();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the clock runs only while the Inbox is in front, as the top screen or as the sidebar
  useEffect(() => {
    if (!shown) return;

    const tick = () => setNow(Date.now());
    let timer: ReturnType<typeof setInterval> | undefined;
    const pause = () => {
      clearInterval(timer);
      timer = undefined;
    };
    const resume = () => {
      tick();
      if (timer === undefined) timer = setInterval(tick, TICK_MS);
    };

    if (AppState.currentState === "active") resume();
    else tick();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") resume();
      else pause();
    });

    return () => {
      pause();
      subscription.remove();
    };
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
  const { chats, listed: all, activity } = useServerFeeds();
  const records = activity.status === "ready" ? activity.data.records : [];

  return {
    chats: all.filter((row) => row.parent === undefined && row.archived !== true),
    marks: chatMarks(all, records),
    ready: chats.status === "ready",
  };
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

type DaySection = "pinned" | "today" | "yesterday" | "week" | "earlier";

const daySectionTitles = {
  pinned: "Pinned",
  today: "Today",
  yesterday: "Yesterday",
  week: "This week",
  earlier: "Earlier",
} as const satisfies Record<DaySection, string>;

const SECTION_ORDER: readonly DaySection[] = ["pinned", "today", "yesterday", "week", "earlier"];

const WEEK_DAYS = 7;

interface Dated {
  readonly pinned?: boolean;
  readonly updated_at: string;
}

function groupByDay<T extends Dated>(
  items: readonly T[],
  now: number,
): readonly { readonly section: DaySection; readonly items: readonly T[] }[] {
  const at = (item: T) => parseTimestampMs(item.updated_at);
  const newest = items.toSorted((left, right) => at(right) - at(left));
  const today = startOfDay(now, 0);
  const yesterday = startOfDay(now, 1);
  const week = startOfDay(now, WEEK_DAYS - 1);

  const daySection = (item: T): DaySection => {
    if (item.pinned === true) return "pinned";

    if (at(item) >= today) return "today";

    if (at(item) >= yesterday) return "yesterday";

    return at(item) >= week ? "week" : "earlier";
  };

  return SECTION_ORDER.map((section) => ({
    section,
    items: newest.filter((item) => daySection(item) === section),
  })).filter((group) => group.items.length > 0);
}

function startOfDay(now: number, daysBack: number): number {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - daysBack);

  return day.getTime();
}
