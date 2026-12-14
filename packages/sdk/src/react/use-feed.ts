import type { Connection, ConnectionState } from "../connect/index.ts";
import type {
  ActivityListed,
  CanvasCanvases,
  ChatsChange,
  ChatsListChange,
  ChatsWorkChange,
  IdChat,
  IdEntry,
  ModelsView,
  ResourcesCatalog,
  SettingsSetting,
  TerminalsListed,
  WorkspaceChange,
  WorkspacesWorkspaceList,
} from "../server/client.ts";
import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * A watched snapshot: idle without a key, loading, ready with the latest data, or the error that
 * ended the watch.
 */
export type FeedState<T> =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly data: T }
  | { readonly status: "error"; readonly message: string };

interface KeyedFeed<T> {
  readonly key: string | undefined;
  readonly state: FeedState<T>;
}

const IDLE: FeedState<never> = { status: "idle" };
const LOADING: FeedState<never> = { status: "loading" };

function sameJSON(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = Object.entries(a);
  const right = Object.entries(b);
  return (
    left.length === right.length &&
    left.every(([key, value], i) => right[i]?.[0] === key && sameJSON(value, right[i]?.[1]))
  );
}

/**
 * Reads a watch until the returned function stops it, reporting each snapshot or the error that
 * ended it. A snapshot equal to the last one reported, as a watch sends again after a reconnect,
 * isn't reported.
 */
export function subscribeSnapshot<T>(
  openStream: (signal: AbortSignal) => AsyncIterable<T>,
  onUpdate: (state: FeedState<T>) => void,
): () => void {
  const controller = new AbortController();
  void (async () => {
    let shown: { readonly data: T } | undefined;
    try {
      for await (const snapshot of openStream(controller.signal)) {
        if (controller.signal.aborted) return;
        if (shown !== undefined && sameJSON(shown.data, snapshot)) continue;
        shown = { data: snapshot };
        onUpdate({ status: "ready", data: snapshot });
      }
    } catch (cause: unknown) {
      if (controller.signal.aborted) return;
      const message = cause instanceof Error ? cause.message : String(cause);
      onUpdate({ status: "error", message });
    }
  })();

  return () => {
    controller.abort();
  };
}

/**
 * Watches a stream while `key` is set and returns its latest snapshot. A new key or a change in
 * `deps` starts the watch again.
 */
export function useSnapshotFeed<T>(
  key: string | undefined,
  openStream: (signal: AbortSignal) => AsyncIterable<T>,
  deps: readonly unknown[],
): FeedState<T> {
  const [entry, setEntry] = useState<KeyedFeed<T>>({
    key,
    state: key === undefined ? IDLE : LOADING,
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Subscribes to a server watch feed and replaces state with each whole snapshot.
  useEffect(() => {
    if (key === undefined) return undefined;
    return subscribeSnapshot(openStream, (state) => setEntry({ key, state }));
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- Caller supplies the exact feed identity dependencies.
  }, [key, ...deps]);

  if (key === undefined) return IDLE;
  return entry.key === key ? entry.state : LOADING;
}

/**
 * The connection's {@linkcode ConnectionState}, rendering again as it changes. With `select`, only
 * what it picks, rendering again when that changes by `Object.is`, so it must not build a new
 * object on each call.
 *
 * @example
 * ```ts
 * const open = useConnectionState(connection, (state) => state.kind === "open");
 * ```
 */
export function useConnectionState(connection: Connection): ConnectionState;
export function useConnectionState<S>(
  connection: Connection,
  select: (state: ConnectionState) => S,
): S;
export function useConnectionState<S>(
  connection: Connection,
  select?: (state: ConnectionState) => S,
): ConnectionState | S {
  const read = (): ConnectionState | S => {
    const state = connection.state.get();
    return select === undefined ? state : select(state);
  };
  return useSyncExternalStore(connection.state.subscribe, read, read);
}

async function* limitedChats(
  connection: Connection,
  limit: number,
  signal: AbortSignal,
): AsyncIterable<ChatsListChange & { readonly limit: number }> {
  for await (const snapshot of connection.watch("chats.watch", { limit }, { signal })) {
    yield { ...snapshot, limit };
  }
}

/** The chats list's first `limit` root chats. Raising the limit keeps the rows held until the longer list arrives. */
export function useChatsFeed(
  connection: Connection,
  limit = 50,
): FeedState<ChatsListChange & { readonly limit: number }> {
  return useSnapshotFeed("chats.watch", (signal) => limitedChats(connection, limit, signal), [
    connection,
    limit,
  ]);
}

/**
 * A chat's latest turns, from `turns.watch`. A new `attempt` starts the watch again from loading,
 * as trying again does after the watch ended in an error.
 */
export function useTurnsFeed(
  connection: Connection,
  chatId: IdChat | undefined,
  attempt = 0,
): FeedState<ChatsChange> {
  return useSnapshotFeed(
    chatId === undefined ? undefined : `turns.watch:${chatId}:${String(attempt)}`,
    (signal) => connection.watch("turns.watch", { chat: chatId ?? "" }, { signal }),
    [connection, chatId],
  );
}

/** How {@linkcode useWorkFeed} and {@linkcode useTurnSteps} read a turn's steps. */
export interface WorkReadOptions {
  /**
   * Read the steps as `work.list` and `work.watch` send them with `brief`: each tool call's step
   * says what the call was and how it ended, without its output, the files it wrote, the images it
   * returned or the calls made inside it other than those that delegate, and live thinking and
   * tool output carry only their kind. Enough for a transcript that doesn't open the calls, and a
   * page holds far more steps.
   *
   * @default false
   */
  readonly brief?: boolean;
}

/** The steps of one turn, from `work.watch`; see {@linkcode WorkReadOptions} for `brief`. */
export function useWorkFeed(
  connection: Connection,
  chatId: IdChat | undefined,
  turnId: IdEntry | undefined,
  { brief = false }: WorkReadOptions = {},
): FeedState<ChatsWorkChange> {
  const key =
    chatId === undefined || turnId === undefined
      ? undefined
      : `work.watch:${chatId}:${turnId}${brief ? ":brief" : ""}`;
  return useSnapshotFeed(
    key,
    (signal) =>
      connection.watch(
        "work.watch",
        { chat: chatId ?? "", turn: turnId ?? "", ...(brief ? { brief } : {}) },
        { signal },
      ),
    [connection, chatId, turnId, brief],
  );
}

/** What waits on the owner across chats, from `activity.watch`. */
export function useActivityFeed(connection: Connection): FeedState<ActivityListed> {
  return useSnapshotFeed(
    "activity.watch",
    (signal) => connection.watch("activity.watch", {}, { signal }),
    [connection],
  );
}

/** A chat's terminals, where the jobs its agent ran in the background live. */
export function useTerminalsFeed(
  connection: Connection,
  chatId: IdChat | undefined,
): FeedState<TerminalsListed> {
  return useSnapshotFeed(
    chatId === undefined ? undefined : `terminals.watch:${chatId}`,
    (signal) => connection.watch("terminals.watch", { chat: chatId }, { signal }),
    [connection, chatId],
  );
}

/** A chat's canvases, from `canvas.watch`. */
export function useCanvasesFeed(
  connection: Connection,
  chatId: IdChat | undefined,
): FeedState<CanvasCanvases> {
  return useSnapshotFeed(
    chatId === undefined ? undefined : `canvas.watch:${chatId}`,
    (signal) => connection.watch("canvas.watch", { chat: chatId ?? "" }, { signal }),
    [connection, chatId],
  );
}

/** The providers and models, from `models.watch`. */
export function useModelsFeed(connection: Connection): FeedState<ModelsView> {
  return useSnapshotFeed(
    "models.watch",
    (signal) => connection.watch("models.watch", {}, { signal }),
    [connection],
  );
}

/** What a folder brings to a chat: skills, commands and instructions, from `catalog.watch`. */
export function useCatalogFeed(
  connection: Connection,
  folder: string | undefined,
): FeedState<ResourcesCatalog> {
  return useSnapshotFeed(
    folder === undefined ? undefined : `catalog.watch:${folder}`,
    (signal) => connection.watch("catalog.watch", { folder }, { signal }),
    [connection, folder],
  );
}

/** What a folder brings to a chat, or, with no folder, only what the home brings. */
export function useFolderOrHomeCatalogFeed(
  connection: Connection,
  folder: string | undefined,
): FeedState<ResourcesCatalog> {
  return useSnapshotFeed(
    `catalog.watch:${folder ?? "~"}`,
    (signal) =>
      connection.watch("catalog.watch", folder === undefined ? {} : { folder }, { signal }),
    [connection, folder],
  );
}

/** The server's settings, from `settings.watch`. */
export function useSettingsFeed(
  connection: Connection,
): FeedState<{ readonly settings: readonly SettingsSetting[] }> {
  return useSnapshotFeed(
    "settings.watch",
    (signal) => connection.watch("settings.watch", {}, { signal }),
    [connection],
  );
}

/** The owner's workspaces, from `workspaces.watch`. */
export function useWorkspacesFeed(connection: Connection): FeedState<WorkspacesWorkspaceList> {
  return useSnapshotFeed(
    "workspaces.watch",
    (signal) => connection.watch("workspaces.watch", {}, { signal }),
    [connection],
  );
}

/** A folder's git status, from `git.watch`. */
export function useGitFeed(
  connection: Connection,
  folder: string | undefined,
): FeedState<WorkspaceChange> {
  return useSnapshotFeed(
    folder === undefined ? undefined : `git.watch:${folder}`,
    (signal) => connection.watch("git.watch", { folder: folder ?? "" }, { signal }),
    [connection, folder],
  );
}
