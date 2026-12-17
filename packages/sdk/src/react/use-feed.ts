import type { Connection, ConnectionState } from "../connect/index.ts";
import type {
  ActivityListed,
  CanvasCanvases,
  ChatsChange,
  ChatsListChange,
  ChatsWorkChange,
  Events,
  IdChat,
  IdEntry,
  ModelsView,
  ResourcesCatalog,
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

function plainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sameJSON(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!sameJSON(a[i], b[i])) return false;
    }
    return true;
  }
  if (!plainObject(a) || !plainObject(b)) return false;
  let countA = 0;
  for (const key in a) {
    if (!Object.hasOwn(a, key)) continue;
    countA += 1;
    if (!Object.hasOwn(b, key) || !sameJSON(a[key], b[key])) return false;
  }
  let countB = 0;
  for (const key in b) {
    if (Object.hasOwn(b, key)) countB += 1;
  }
  return countA === countB;
}

const IDLE_RETENTION_MS = 5 * 60_000;
const MAX_RETAINED_IDLE = 3;

interface Retention {
  readonly all: Set<() => void>;
  readonly idle: Set<() => void>;
}

const retentions = new WeakMap<Connection, Retention>();

function unref(timer: unknown): void {
  if (typeof timer !== "object" || timer === null || !("unref" in timer)) return;
  if (typeof timer.unref === "function") timer.unref();
}

function connectionHalted(connection: Connection): boolean {
  const kind = connection.state.get().kind;
  return kind === "closed" || kind === "refused";
}

function retentionFor(connection: Connection): Retention {
  const existing = retentions.get(connection);
  if (existing !== undefined) return existing;

  const retention: Retention = { all: new Set(), idle: new Set() };
  const unsub = connection.state.subscribe(() => {
    if (!connectionHalted(connection)) return;
    for (const dispose of retention.all) dispose();
    unsub();
    retentions.delete(connection);
  });
  retentions.set(connection, retention);
  return retention;
}

interface SharedEntry<T> {
  state: FeedState<T>;
  readonly listeners: Set<(state: FeedState<T>) => void>;
  readonly dispose: () => void;
  idleTimer: ReturnType<typeof setTimeout> | undefined;
  ended: boolean;
  disposed: boolean;
}

interface FeedPool<T> {
  peek(connection: Connection, streamKey: string): FeedState<T> | undefined;
  subscribe(
    connection: Connection,
    streamKey: string,
    openStream: (signal: AbortSignal) => AsyncIterable<T>,
    retain: boolean,
    onUpdate: (state: FeedState<T>) => void,
  ): () => void;
}

function createFeedPool<T>(): FeedPool<T> {
  const byConnection = new WeakMap<Connection, Map<string, SharedEntry<T>>>();

  const open = (
    entries: Map<string, SharedEntry<T>>,
    retention: Retention,
    streamKey: string,
    openStream: (signal: AbortSignal) => AsyncIterable<T>,
  ): SharedEntry<T> => {
    let stop: () => void = () => undefined;
    const entry: SharedEntry<T> = {
      state: LOADING,
      listeners: new Set(),
      idleTimer: undefined,
      ended: false,
      disposed: false,
      dispose: () => {
        if (entry.disposed) return;
        entry.disposed = true;
        clearTimeout(entry.idleTimer);
        retention.idle.delete(entry.dispose);
        retention.all.delete(entry.dispose);
        if (entries.get(streamKey) === entry) entries.delete(streamKey);
        stop();
      },
    };
    stop = subscribeSnapshot(openStream, (next) => {
      if (entry.disposed) return;
      entry.state = next;
      if (next.status === "error") entry.ended = true;
      for (const listener of entry.listeners) listener(next);
      if (entry.ended && entry.listeners.size === 0) entry.dispose();
    });
    entries.set(streamKey, entry);
    retention.all.add(entry.dispose);
    return entry;
  };

  return {
    peek(connection, streamKey) {
      const entry = byConnection.get(connection)?.get(streamKey);
      if (entry === undefined || entry.ended || entry.state.status === "loading") return undefined;
      return entry.state;
    },
    subscribe(connection, streamKey, openStream, retain, onUpdate) {
      let entries = byConnection.get(connection);
      if (entries === undefined) {
        entries = new Map();
        byConnection.set(connection, entries);
      }
      const retention = retentionFor(connection);
      let entry = entries.get(streamKey);
      if (entry?.ended === true) {
        entry.dispose();
        entry = undefined;
      }
      if (entry === undefined) {
        entry = open(entries, retention, streamKey, openStream);
      } else {
        clearTimeout(entry.idleTimer);
        entry.idleTimer = undefined;
        retention.idle.delete(entry.dispose);
      }

      const active = entry;
      active.listeners.add(onUpdate);
      if (active.state.status !== "loading") onUpdate(active.state);

      return () => {
        active.listeners.delete(onUpdate);
        if (active.listeners.size > 0 || active.disposed) return;
        if (!retain || active.ended || connectionHalted(connection)) return active.dispose();
        retention.idle.add(active.dispose);
        active.idleTimer = setTimeout(active.dispose, IDLE_RETENTION_MS);
        unref(active.idleTimer);
        for (const dispose of retention.idle) {
          if (retention.idle.size <= MAX_RETAINED_IDLE) break;
          dispose();
        }
      };
    },
  };
}

function useSharedSnapshotFeed<T>(
  pool: FeedPool<T>,
  connection: Connection,
  key: string | undefined,
  streamKey: string | undefined,
  openStream: (signal: AbortSignal) => AsyncIterable<T>,
  retain = true,
): FeedState<T> {
  const cached = streamKey === undefined ? undefined : pool.peek(connection, streamKey);
  const [entry, setEntry] = useState<KeyedFeed<T>>(() => ({
    key,
    state: key === undefined ? IDLE : (cached ?? LOADING),
  }));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Subscribes to a shared server watch feed with deduplication and idle retention.
  useEffect(() => {
    if (key === undefined || streamKey === undefined) return undefined;
    return pool.subscribe(connection, streamKey, openStream, retain, (state) => {
      setEntry((current) =>
        current.key === key && current.state === state ? current : { key, state },
      );
    });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- streamKey and connection uniquely identify the watch.
  }, [pool, connection, key, streamKey, retain]);

  if (key === undefined) return IDLE;
  if (entry.key === key && entry.state.status !== "loading") return entry.state;
  if (cached !== undefined) return cached;
  return entry.key === key ? entry.state : LOADING;
}

const chatsPool = createFeedPool<ChatsListChange & { readonly limit: number }>();
const turnsPool = createFeedPool<ChatsChange>();
const workPool = createFeedPool<ChatsWorkChange>();
const activityPool = createFeedPool<ActivityListed>();
const terminalsPool = createFeedPool<TerminalsListed>();
const canvasesPool = createFeedPool<CanvasCanvases>();
const modelsPool = createFeedPool<ModelsView>();
const catalogPool = createFeedPool<ResourcesCatalog>();
const settingsPool = createFeedPool<Events<"settings.watch">>();
const workspacesPool = createFeedPool<WorkspacesWorkspaceList>();
const gitPool = createFeedPool<WorkspaceChange>();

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
  let lastIn: ChatsListChange | undefined;
  let lastOut: (ChatsListChange & { readonly limit: number }) | undefined;
  for await (const snapshot of connection.watch("chats.watch", { limit }, { signal })) {
    if (snapshot !== lastIn || lastOut === undefined) {
      lastIn = snapshot;
      lastOut = { ...snapshot, limit };
    }
    yield lastOut;
  }
}

/** The chats list's first `limit` root chats. Raising the limit keeps the rows held until the longer list arrives. */
export function useChatsFeed(
  connection: Connection,
  limit = 50,
): FeedState<ChatsListChange & { readonly limit: number }> {
  return useSharedSnapshotFeed(
    chatsPool,
    connection,
    "chats.watch",
    `chats.watch:${String(limit)}`,
    (signal) => limitedChats(connection, limit, signal),
    false,
  );
}

export function useTurnsFeed(
  connection: Connection,
  chatId: IdChat | undefined,
  attempt = 0,
  { brief = false }: WorkReadOptions = {},
): FeedState<ChatsChange> {
  const key =
    chatId === undefined
      ? undefined
      : `turns.watch:${chatId}:${String(attempt)}${brief ? ":brief" : ""}`;
  return useSharedSnapshotFeed(turnsPool, connection, key, key, (signal) =>
    connection.watch(
      "turns.watch",
      brief ? { chat: chatId ?? "", brief } : { chat: chatId ?? "" },
      { signal },
    ),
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
  return useSharedSnapshotFeed(workPool, connection, key, key, (signal) =>
    connection.watch(
      "work.watch",
      { chat: chatId ?? "", turn: turnId ?? "", ...(brief ? { brief } : {}) },
      { signal },
    ),
  );
}

/** What waits on the owner across chats, from `activity.watch`. */
export function useActivityFeed(connection: Connection): FeedState<ActivityListed> {
  return useSharedSnapshotFeed(
    activityPool,
    connection,
    "activity.watch",
    "activity.watch",
    (signal) => connection.watch("activity.watch", {}, { signal }),
  );
}

/** A chat's terminals, where the jobs its agent ran in the background live. */
export function useTerminalsFeed(
  connection: Connection,
  chatId: IdChat | undefined,
): FeedState<TerminalsListed> {
  const key = chatId === undefined ? undefined : `terminals.watch:${chatId}`;
  return useSharedSnapshotFeed(terminalsPool, connection, key, key, (signal) =>
    connection.watch("terminals.watch", { chat: chatId }, { signal }),
  );
}

/** A chat's canvases, from `canvas.watch`. */
export function useCanvasesFeed(
  connection: Connection,
  chatId: IdChat | undefined,
): FeedState<CanvasCanvases> {
  const key = chatId === undefined ? undefined : `canvas.watch:${chatId}`;
  return useSharedSnapshotFeed(canvasesPool, connection, key, key, (signal) =>
    connection.watch("canvas.watch", { chat: chatId ?? "" }, { signal }),
  );
}

/** The providers and models, from `models.watch`. */
export function useModelsFeed(connection: Connection): FeedState<ModelsView> {
  return useSharedSnapshotFeed(modelsPool, connection, "models.watch", "models.watch", (signal) =>
    connection.watch("models.watch", {}, { signal }),
  );
}

/** What a folder brings to a chat: skills, commands and instructions, from `catalog.watch`. */
export function useCatalogFeed(
  connection: Connection,
  folder: string | undefined,
): FeedState<ResourcesCatalog> {
  const key = folder === undefined ? undefined : `catalog.watch:${folder}`;
  return useSharedSnapshotFeed(catalogPool, connection, key, key, (signal) =>
    connection.watch("catalog.watch", { folder }, { signal }),
  );
}

/** What a folder brings to a chat, or, with no folder, only what the home brings. */
export function useFolderOrHomeCatalogFeed(
  connection: Connection,
  folder: string | undefined,
): FeedState<ResourcesCatalog> {
  const key = `catalog.watch:${folder ?? "~"}`;
  return useSharedSnapshotFeed(catalogPool, connection, key, key, (signal) =>
    connection.watch("catalog.watch", folder === undefined ? {} : { folder }, { signal }),
  );
}

/** The server's settings, from `settings.watch`. */
export function useSettingsFeed(connection: Connection): FeedState<Events<"settings.watch">> {
  const key = "settings.watch";
  return useSharedSnapshotFeed(settingsPool, connection, key, key, (signal) =>
    connection.watch("settings.watch", {}, { signal }),
  );
}

/** The owner's workspaces, from `workspaces.watch`. */
export function useWorkspacesFeed(connection: Connection): FeedState<WorkspacesWorkspaceList> {
  return useSharedSnapshotFeed(
    workspacesPool,
    connection,
    "workspaces.watch",
    "workspaces.watch",
    (signal) => connection.watch("workspaces.watch", {}, { signal }),
  );
}

/** A folder's git status, from `git.watch`. */
export function useGitFeed(
  connection: Connection,
  folder: string | undefined,
): FeedState<WorkspaceChange> {
  const key = folder === undefined ? undefined : `git.watch:${folder}`;
  return useSharedSnapshotFeed(gitPool, connection, key, key, (signal) =>
    connection.watch("git.watch", { folder: folder ?? "" }, { signal }),
  );
}
