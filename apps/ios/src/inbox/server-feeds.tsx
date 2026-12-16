import { createContext, use, useEffect, useEffectEvent, useState } from "react";
import type { ReactNode } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import {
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
import { useWarmTranscripts } from "../chat/transcript-keeper.ts";
import { useHost } from "../computers/host-context.tsx";
import { debounced } from "../store/kept.ts";
import { saveWhenBackgrounded } from "../store/quiet.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { readKeptChats, writeKeptChats } from "./kept-chats.ts";
import type { WatchedChats } from "./kept-chats.ts";

/**
 * The server's chat list, what waits on the owner, the folders and the models, each watched once
 * for every screen, the sidebar, the tray, the banner and the composer.
 */
export interface ServerFeeds {
  readonly connection: Connection;
  readonly chats: FeedState<ChatsListChange & { readonly limit: number }>;
  /**
   * The chats list to draw: the watched one, or until it arrives the one kept from the last time
   * the server sent it. Only `chats` says what the server holds now.
   */
  readonly shownChats: WatchedChats | undefined;
  /** The shown chats with the pinned ones the page leaves out, or none before any list. */
  readonly listed: readonly ChatsRow[];
  readonly activity: FeedState<ActivityListed>;
  readonly workspaces: FeedState<WorkspacesWorkspaceList>;
  /** The providers, their models and the default new chats start on. */
  readonly models: FeedState<ModelsView>;
  /** How many root chats the watch asks for; the snapshot's own `limit` trails it while more load. */
  readonly limit: number;
  /** Watches more of the older chats once the current page is in. */
  readonly loadMore: () => void;
}

const Feeds = createContext<ServerFeeds | undefined>(undefined);

/**
 * Watches the feeds for everything under it. The root layout mounts it just inside `HostProvider`,
 * around the surfaces, the stack and the waiting banner, so they share one watch of each.
 */
export function ServerFeedsProvider({ children }: { children: ReactNode }) {
  const { connection } = useHost();
  const watch = useWatchLimit();
  const chats = useChatsFeed(connection, watch.limit);
  const kept = useKeptChats(chats, watch.limit);
  const shownChats = chats.status === "ready" ? chats.data : kept;
  const activity = useActivityFeed(connection);
  const workspaces = useWorkspacesFeed(connection);
  const models = useModelsFeed(connection);
  const listed = shownChats === undefined ? NO_CHATS : withPinned(shownChats);
  useWarmTranscripts(chats.status === "ready" ? listed : NO_CHATS);

  return (
    <Feeds
      value={{
        connection,
        chats,
        shownChats,
        listed,
        activity,
        workspaces,
        models,
        limit: watch.limit,
        loadMore: () => watch.loadMore(chats),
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
  const [kept] = useState(() => ({ store: store.id, list: readKeptChats(store.kept, limit) }));
  const [keeper] = useState(() => debounced({ wait: KEEP_WAIT_MS, maxWait: KEEP_MAX_WAIT_MS }));
  const watched = chats.status === "ready" ? chats.data : undefined;

  const schedule = useEffectEvent(() => {
    if (watched === undefined) return;
    const storage = store.kept;

    keeper.schedule(() => {
      writeKeptChats(storage, watched);
    });
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps each list the server sends; the debounce decides when it is written
  useEffect(() => schedule(), [watched]);

  useMountEffect(() => {
    const stop = saveWhenBackgrounded(() => keeper.flush());

    return () => {
      stop();
      keeper.flush();
    };
  });

  return kept.store === store.id ? kept.list : undefined;
}

export function useServerFeeds(): ServerFeeds {
  const feeds = use(Feeds);

  if (feeds === undefined) throw new Error("The server's feeds are not available.");

  return feeds;
}

/** The page of chats with the pinned ones it leaves out. */
export function withPinned({ chats, pinned }: ChatsListChange): readonly ChatsRow[] {
  const ids = new Set(chats.map((row) => row.id));

  return [...chats, ...(pinned ?? []).filter((row) => !ids.has(row.id))];
}
