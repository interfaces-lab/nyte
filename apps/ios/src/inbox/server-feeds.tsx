import { createContext, use, useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import {
  feedShown,
  useActivityFeed,
  useChatsFeed,
  useModelsFeed,
  useWatchLimit,
  useWorkspacesFeed,
} from "@nyte-ai/sdk/react";
import type { FeedState } from "@nyte-ai/sdk/react";
import type {
  ActivityListed,
  ChatsListChange,
  ChatsRow,
  ModelsView,
  WorkspacesWorkspaceList,
} from "@nyte-ai/sdk/server";
import { chatMarks } from "@nyte-ai/sdk/view";
import type { ChatMarks } from "@nyte-ai/sdk/view";
import { useWarmTranscripts } from "../chat/transcript-keeper.ts";
import type { TranscriptWarmer } from "../chat/warm-transcripts.ts";
import { useChosenProject } from "../composer/projects.ts";
import type { Projects } from "../composer/projects.ts";
import { useHost } from "../computers/host-context.tsx";
import { debounced } from "../store/kept.ts";
import { saveWhenBackgrounded } from "../store/quiet.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { readKeptChats, writeKeptChats } from "./kept-chats.ts";
import type { WatchedChats } from "./kept-chats.ts";
import { activityAt } from "./sessions.ts";

export interface ServerFeeds {
  readonly connection: Connection;
  readonly chats: FeedState<ChatsListChange & { readonly limit: number }>;
  readonly shownChats: WatchedChats | undefined;
  readonly listed: readonly ChatsRow[];
  readonly roots: readonly ChatsRow[];
  readonly marks: ChatMarks;
  readonly projects: Projects;
  readonly activity: FeedState<ActivityListed>;
  readonly workspaces: FeedState<WorkspacesWorkspaceList>;
  readonly models: FeedState<ModelsView>;
  readonly limit: number;
  readonly loadMore: () => void;
  readonly warmer: TranscriptWarmer;
}

const Feeds = createContext<ServerFeeds | undefined>(undefined);

export function ServerFeedsProvider({ children }: { children: ReactNode }) {
  const { connection, store } = useHost();
  const watch = useWatchLimit();
  const chats = useChatsFeed(connection, watch.limit);
  const kept = useKeptChats(chats, watch.limit);
  const [beforePaging, setBeforePaging] = useState<WatchedChats>();
  const shownChats = feedShown(chats) ?? beforePaging ?? kept;
  const activity = useActivityFeed(connection);
  const workspaces = useWorkspacesFeed(connection);
  const models = useModelsFeed(connection);
  const listed = shownChats === undefined ? NO_CHATS : withPinned(shownChats);
  const roots = listed
    .filter((row) => row.parent === undefined && row.archived !== true)
    .toSorted((left, right) => activityAt(right) - activityAt(left));
  const marks = chatMarks(listed, activity.status === "ready" ? activity.data.records : []);
  const projects = useChosenProject(store, workspaces, roots);
  const warmer = useWarmTranscripts(
    chats.status === "ready" ? chats.data : undefined,
    chats.status === "ready" ? listed : NO_CHATS,
  );

  return (
    <Feeds
      value={{
        connection,
        chats,
        shownChats,
        listed,
        roots,
        marks,
        projects,
        activity,
        workspaces,
        models,
        limit: watch.limit,
        loadMore: () => {
          if (chats.status === "ready") setBeforePaging(chats.data);
          watch.loadMore(chats);
        },
        warmer,
      }}
    >
      {children}
    </Feeds>
  );
}

const NO_CHATS: readonly ChatsRow[] = [];

const KEEP_WAIT_MS = 1500;

const KEEP_MAX_WAIT_MS = 5000;

function useKeptChats(chats: ServerFeeds["chats"], limit: number): WatchedChats | undefined {
  const { store } = useHost();
  const [kept] = useState(() => readKeptChats(store.kept, limit));
  const [keeper] = useState(() => debounced({ wait: KEEP_WAIT_MS, maxWait: KEEP_MAX_WAIT_MS }));
  const watched = chats.status === "ready" ? chats.data : undefined;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps each list the server sends; the debounce decides when it is written
  useEffect(() => {
    if (watched !== undefined) keeper.schedule(() => writeKeptChats(store.kept, watched));
  }, [keeper, store.kept, watched]);

  useMountEffect(() => {
    const stop = saveWhenBackgrounded(() => keeper.flush());

    return () => {
      stop();
      keeper.flush();
    };
  });

  return kept;
}

export function useServerFeeds(): ServerFeeds {
  const feeds = use(Feeds);

  if (feeds === undefined) throw new Error("The server's feeds are not available.");

  return feeds;
}

export function useProjects(): Projects {
  return useServerFeeds().projects;
}

export function withPinned({ chats, pinned }: ChatsListChange): readonly ChatsRow[] {
  const ids = new Set(chats.map((row) => row.id));

  return [...chats, ...(pinned ?? []).filter((row) => !ids.has(row.id))];
}
