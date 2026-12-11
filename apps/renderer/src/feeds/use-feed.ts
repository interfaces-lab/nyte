import type { ConnectionState } from "@nyte-ai/sdk/connect";
import type {
  ChatsChange,
  ChatsListChange,
  ChatsWorkChange,
  IdChat,
  IdEntry,
} from "@nyte-ai/sdk/server";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { FeedRegistry } from "./connection.ts";
import type {
  ActivitySnapshot,
  CatalogSnapshot,
  ChatsSnapshot,
  GitSnapshot,
  ModelsSnapshot,
  TurnsSnapshot,
  WorkSnapshot,
  WorkspacesSnapshot,
} from "./types.ts";

export type {
  ActivitySnapshot,
  CatalogSnapshot,
  ChatsSnapshot,
  GitSnapshot,
  ModelsSnapshot,
  TurnsSnapshot,
  WorkSnapshot,
  WorkspacesSnapshot,
} from "./types.ts";

export type FeedStatus = "loading" | "ready" | "error";

export interface FeedState<T> {
  readonly status: FeedStatus;
  readonly data: T | undefined;
  readonly error: string | undefined;
}

interface KeyedFeedState<T> {
  readonly key: string | undefined;
  readonly state: FeedState<T>;
}

const LOADING_STATE: FeedState<never> = {
  status: "loading",
  data: undefined,
  error: undefined,
};

const EMPTY_READY_STATE: FeedState<never> = {
  status: "ready",
  data: undefined,
  error: undefined,
};

export function toChatsSnapshot(event: ChatsListChange): ChatsSnapshot {
  return {
    chats: event.chats,
    more: event.more ?? false,
  };
}

export function toTurnsSnapshot(event: ChatsChange): TurnsSnapshot {
  return {
    chat: event.chat,
    head: event.head,
    turns: event.turns,
    runs: event.runs,
    earlier: event.earlier,
    inbox: event.inbox,
    waiting: event.waiting ?? 0,
    waitingIds: event.waiting_ids ?? [],
    live: event.live,
  };
}

export function toWorkSnapshot(event: ChatsWorkChange): WorkSnapshot {
  return {
    head: event.head,
    steps: event.steps,
    earlier: event.earlier,
    live: event.live,
  };
}

function subscribeFeed<T, E>(
  registry: FeedRegistry,
  feedKey: string,
  stream: (signal: AbortSignal) => AsyncIterable<E>,
  project: (event: E) => T,
  setEntry: Dispatch<SetStateAction<KeyedFeedState<T>>>,
): () => void {
  const controller = new AbortController();
  const untrack = registry.trackFeed(feedKey);

  void (async () => {
    try {
      for await (const event of stream(controller.signal)) {
        if (controller.signal.aborted) return;

        setEntry({
          key: feedKey,
          state: {
            status: "ready",
            data: project(event),
            error: undefined,
          },
        });
      }
    } catch (cause: unknown) {
      if (controller.signal.aborted) return;

      setEntry({
        key: feedKey,
        state: {
          status: "error",
          data: undefined,
          error: cause instanceof Error ? cause.message : String(cause),
        },
      });
    }
  })();

  return () => {
    controller.abort();
    untrack();
  };
}

function resolveKeyedState<T>(entry: KeyedFeedState<T>, feedKey: string | undefined): FeedState<T> {
  if (feedKey === undefined) return EMPTY_READY_STATE;
  if (entry.key === feedKey) return entry.state;

  return LOADING_STATE;
}

export function useConnectionState(registry: FeedRegistry): ConnectionState {
  return useSyncExternalStore(
    registry.connection.state.subscribe,
    registry.connection.state.get,
    registry.connection.state.get,
  );
}

export function useChatsFeed(registry: FeedRegistry): FeedState<ChatsSnapshot> {
  const feedKey = "chats.watch";
  const [entry, setEntry] = useState<KeyedFeedState<ChatsSnapshot>>({
    key: feedKey,
    state: LOADING_STATE,
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Synchronizes React state with an external server WebSocket feed subscription.
  useEffect(
    () =>
      subscribeFeed(
        registry,
        feedKey,
        (signal) => registry.connection.watch("chats.watch", {}, { signal }),
        toChatsSnapshot,
        setEntry,
      ),
    [registry],
  );

  return resolveKeyedState(entry, feedKey);
}

export function useTurnsFeed(
  registry: FeedRegistry,
  chatId: IdChat | undefined,
): FeedState<TurnsSnapshot> {
  const feedKey = chatId === undefined ? undefined : `turns.watch:${chatId}`;
  const [entry, setEntry] = useState<KeyedFeedState<TurnsSnapshot>>({
    key: feedKey,
    state: feedKey === undefined ? EMPTY_READY_STATE : LOADING_STATE,
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Synchronizes React state with an external server WebSocket feed subscription.
  useEffect(() => {
    if (chatId === undefined || feedKey === undefined) return undefined;

    return subscribeFeed(
      registry,
      feedKey,
      (signal) => registry.connection.watch("turns.watch", { chat: chatId }, { signal }),
      toTurnsSnapshot,
      setEntry,
    );
  }, [registry, chatId, feedKey]);

  return resolveKeyedState(entry, feedKey);
}

export function useWorkFeed(
  registry: FeedRegistry,
  chatId: IdChat | undefined,
  turnId: IdEntry | undefined,
): FeedState<WorkSnapshot> {
  const feedKey =
    chatId === undefined || turnId === undefined ? undefined : `work.watch:${chatId}:${turnId}`;
  const [entry, setEntry] = useState<KeyedFeedState<WorkSnapshot>>({
    key: feedKey,
    state: feedKey === undefined ? EMPTY_READY_STATE : LOADING_STATE,
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Synchronizes React state with an external server WebSocket feed subscription.
  useEffect(() => {
    if (chatId === undefined || turnId === undefined || feedKey === undefined) return undefined;

    return subscribeFeed(
      registry,
      feedKey,
      (signal) =>
        registry.connection.watch("work.watch", { chat: chatId, turn: turnId }, { signal }),
      toWorkSnapshot,
      setEntry,
    );
  }, [registry, chatId, turnId, feedKey]);

  return resolveKeyedState(entry, feedKey);
}

export function useActivityFeed(registry: FeedRegistry): FeedState<ActivitySnapshot> {
  const feedKey = "activity.watch";
  const [entry, setEntry] = useState<KeyedFeedState<ActivitySnapshot>>({
    key: feedKey,
    state: LOADING_STATE,
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Synchronizes React state with an external server WebSocket feed subscription.
  useEffect(
    () =>
      subscribeFeed(
        registry,
        feedKey,
        (signal) => registry.connection.watch("activity.watch", {}, { signal }),
        (event): ActivitySnapshot => ({ records: event.records }),
        setEntry,
      ),
    [registry],
  );

  return resolveKeyedState(entry, feedKey);
}

export function useWorkspacesFeed(registry: FeedRegistry): FeedState<WorkspacesSnapshot> {
  const feedKey = "workspaces.watch";
  const [entry, setEntry] = useState<KeyedFeedState<WorkspacesSnapshot>>({
    key: feedKey,
    state: LOADING_STATE,
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Synchronizes React state with an external server WebSocket feed subscription.
  useEffect(
    () =>
      subscribeFeed(
        registry,
        feedKey,
        (signal) => registry.connection.watch("workspaces.watch", {}, { signal }),
        (event): WorkspacesSnapshot => ({ workspaces: event.workspaces }),
        setEntry,
      ),
    [registry],
  );

  return resolveKeyedState(entry, feedKey);
}

function subscribeModelsFeed(
  registry: FeedRegistry,
  feedKey: string,
  setEntry: Dispatch<SetStateAction<KeyedFeedState<ModelsSnapshot>>>,
): () => void {
  const controller = new AbortController();
  const untrack = registry.trackFeed(feedKey);

  void (async () => {
    try {
      for await (const glance of registry.connection.watch(
        "models.watch",
        {},
        { signal: controller.signal },
      )) {
        if (controller.signal.aborted) return;

        const view = await registry.connection
          .call("models.list", {}, { signal: controller.signal })
          .catch(() => undefined);

        if (controller.signal.aborted) return;

        setEntry({
          key: feedKey,
          state: {
            status: "ready",
            data: { glance, view },
            error: undefined,
          },
        });
      }
    } catch (cause: unknown) {
      if (controller.signal.aborted) return;

      setEntry({
        key: feedKey,
        state: {
          status: "error",
          data: undefined,
          error: cause instanceof Error ? cause.message : String(cause),
        },
      });
    }
  })();

  return () => {
    controller.abort();
    untrack();
  };
}

export function useModelsFeed(registry: FeedRegistry): FeedState<ModelsSnapshot> {
  const feedKey = "models.watch";
  const [entry, setEntry] = useState<KeyedFeedState<ModelsSnapshot>>({
    key: feedKey,
    state: LOADING_STATE,
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Synchronizes React state with an external server WebSocket feed subscription.
  useEffect(() => subscribeModelsFeed(registry, feedKey, setEntry), [registry]);

  return resolveKeyedState(entry, feedKey);
}

export function useCatalogFeed(
  registry: FeedRegistry,
  folder: string | undefined,
): FeedState<CatalogSnapshot> {
  const feedKey = folder === undefined ? undefined : `catalog.watch:${folder}`;
  const [entry, setEntry] = useState<KeyedFeedState<CatalogSnapshot>>({
    key: feedKey,
    state: feedKey === undefined ? EMPTY_READY_STATE : LOADING_STATE,
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Synchronizes React state with an external server WebSocket feed subscription.
  useEffect(() => {
    if (folder === undefined || feedKey === undefined) return undefined;

    return subscribeFeed(
      registry,
      feedKey,
      (signal) => registry.connection.watch("catalog.watch", { folder }, { signal }),
      (event): CatalogSnapshot => ({ catalog: event }),
      setEntry,
    );
  }, [registry, folder, feedKey]);

  return resolveKeyedState(entry, feedKey);
}

export function useGitFeed(
  registry: FeedRegistry,
  folder: string | undefined,
): FeedState<GitSnapshot> {
  const feedKey = folder === undefined ? undefined : `git.watch:${folder}`;
  const [entry, setEntry] = useState<KeyedFeedState<GitSnapshot>>({
    key: feedKey,
    state: feedKey === undefined ? EMPTY_READY_STATE : LOADING_STATE,
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Synchronizes React state with an external server WebSocket feed subscription.
  useEffect(() => {
    if (folder === undefined || feedKey === undefined) return undefined;

    return subscribeFeed(
      registry,
      feedKey,
      (signal) => registry.connection.watch("git.watch", { folder }, { signal }),
      (event): GitSnapshot => ({ change: event }),
      setEntry,
    );
  }, [registry, folder, feedKey]);

  return resolveKeyedState(entry, feedKey);
}
