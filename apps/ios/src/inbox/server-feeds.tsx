import { createContext, use } from "react";
import type { ReactNode } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import {
  useActivityFeed,
  useChatsFeed,
  useConnectionState,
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
import { useHost } from "../computers/host-context.tsx";

/**
 * The server's chat list, what waits on the owner, the folders and the models, each watched once
 * for every screen, the sidebar, the tray, the banner and the composer.
 */
export interface ServerFeeds {
  readonly connection: Connection;
  readonly chats: FeedState<ChatsListChange & { readonly limit: number }>;
  /** The watched chats with the pinned ones the page leaves out, or none before the first snapshot. */
  readonly listed: readonly ChatsRow[];
  readonly activity: FeedState<ActivityListed>;
  readonly workspaces: FeedState<WorkspacesWorkspaceList>;
  /** The providers, their models and the default new chats start on. */
  readonly models: FeedState<ModelsView>;
  /** How many root chats the watch asks for; the snapshot's own `limit` trails it while more load. */
  readonly limit: number;
  /** Watches more of the older chats once the current page is in. */
  readonly loadMore: () => void;
  /** When the connection lost the server, while it isn't open. */
  readonly awaySince: number | undefined;
}

const Feeds = createContext<ServerFeeds | undefined>(undefined);

/**
 * Watches the feeds for everything under it. The root layout mounts it just inside `HostProvider`,
 * around the surfaces, the stack and the waiting banner, so they share one watch of each.
 */
export function ServerFeedsProvider({ children }: { children: ReactNode }) {
  const { connection, since } = useHost();
  const open = useConnectionState(connection).kind === "open";
  const watch = useWatchLimit();
  const chats = useChatsFeed(connection, watch.limit);
  const activity = useActivityFeed(connection);
  const workspaces = useWorkspacesFeed(connection);
  const models = useModelsFeed(connection);

  return (
    <Feeds
      value={{
        connection,
        chats,
        listed: chats.status === "ready" ? withPinned(chats.data) : [],
        activity,
        workspaces,
        models,
        limit: watch.limit,
        loadMore: () => watch.loadMore(chats),
        awaySince: open ? undefined : since(),
      }}
    >
      {children}
    </Feeds>
  );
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
