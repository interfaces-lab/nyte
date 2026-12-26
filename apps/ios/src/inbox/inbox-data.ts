import { useIsFocused } from "expo-router";
import { useEffect, useEffectEvent, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type {
  ActivityRecord,
  ChatsRow,
  IdWorkspace,
  Params,
  WorkspacesWorkspace,
} from "@nyte-ai/sdk/server";
import { chatAsks, chatDisplayTitle, findWorkspace } from "@nyte-ai/sdk/view";
import { useHostPresentation, useHostStatus } from "../computers/host-context.tsx";
import { awaitingHost } from "../computers/host-status.ts";
import { projectName } from "../composer/projects.ts";
import { useClockValue } from "../ui/second-clock.ts";
import { NO_FOLDER } from "./folder-groups.ts";
import type { NamedFolder } from "./folder-groups.ts";
import type { InboxShow } from "./inbox-show.ts";
import { chatNeed } from "./needs.ts";
import { useServerFeeds } from "./server-feeds.tsx";
import { activityAt, updatedLabel } from "./sessions.ts";

const TICK_MS = 10_000;

export interface InboxFilter {
  readonly search: string;
  readonly project: IdWorkspace | undefined;
  readonly show: InboxShow;
  readonly seekMatches?: boolean;
}

export type Paging = "complete" | "more" | "loading" | "retry";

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

export function useInbox(filter: InboxFilter) {
  const { search, project, show } = filter;
  const feeds = useServerFeeds();
  const { roots: chats, marks, projects: folders } = feeds;
  const workspaces = folders.kind === "ready" ? folders.all : [];
  const watched = feeds.shownChats;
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
    select: ({ pages }) =>
      pages
        .flatMap((page) => page.chats)
        .toSorted((left, right) => activityAt(right) - activityAt(left)),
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
  const now = useInboxClock(useIsFocused());
  const findChatWorkspace = (row: ChatsRow) =>
    findWorkspace(row.project ?? row.folder, workspaces)?.id;
  const records = feeds.activity.status === "ready" ? feeds.activity.data.records : [];
  const named = workspaces.map((workspace): NamedFolder => ({
    id: workspace.id,
    path: workspace.path,
    name: projectName(workspace),
  }));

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
      (show !== "active" || chatNeed(row, marks(row)) !== undefined),
  );
  const view = JSON.stringify([show, project]);
  const [pressed, setPressed] = useState<{ view: string; shown: number }>();
  const pageAddedNoVisibleRow = pressed?.view === view && visible.length <= pressed.shown;
  const seekingMatch =
    filter.seekMatches === true &&
    ((visible.length === 0 && (show !== "all" || project !== undefined)) ||
      (show === "active" && asksUnlisted(records, feeds.listed)));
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
    content = {
      kind: "emptyProject",
      name: folderName(workspaces, project),
      active: show === "active",
    };
  } else if (show !== "all") content = { kind: "nothingShown", show };
  else content = { kind: "empty" };

  return {
    filter,
    content,
    paging,
    chats,
    listed: feeds.listed,
    marks,
    ask: (row: ChatsRow) =>
      records.find((record) => record.state === "blocked" && record.chat === row.id),
    named,
    folders,
    status,
    copy,
    current:
      staleSince === undefined &&
      feeds.chats.status === "ready" &&
      feeds.activity.status === "ready",
    depth: watched?.limit,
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

function asksUnlisted(records: readonly ActivityRecord[], listed: readonly ChatsRow[]): boolean {
  const ids = new Set(listed.map((row) => row.id));

  return [...chatAsks(records).keys()].some((chat) => !ids.has(chat));
}

export function folderName(
  folders: readonly WorkspacesWorkspace[],
  id: IdWorkspace | null,
): string {
  const found = folders.find((folder) => folder.id === id);

  return found === undefined ? NO_FOLDER : projectName(found);
}

export function useInboxClock(ticking: boolean): number {
  return useClockValue(ticking, (time) => time - (time % TICK_MS));
}
