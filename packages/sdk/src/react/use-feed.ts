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
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { runIsActive } from "../view/format.ts";

/**
 * A watched snapshot: idle without a key, loading, ready with the latest data, or the error that
 * ended the watch.
 *
 * The `use…Feed` hooks share one watch for each connection and key, so components that read the
 * same feed open one stream between them. When the last reader unmounts, most feeds keep watching
 * for up to 5 minutes, so a screen that comes back draws at once. A connection keeps at most 16
 * such idle feeds, and stops them all when it closes or is refused. A shared watch that ends
 * before it sends anything reads as an error.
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
const MAX_RETAINED_IDLE = 16;
const ENDED_EMPTY = "The watch ended before it sent anything.";

interface Retention {
  readonly all: Set<() => void>;
  readonly idle: Set<() => void>;
  trimming: boolean;
}

function trimAfterCommit(retention: Retention): void {
  if (retention.trimming) return;
  retention.trimming = true;
  queueMicrotask(() => {
    retention.trimming = false;
    for (const dispose of retention.idle) {
      if (retention.idle.size <= MAX_RETAINED_IDLE) break;
      dispose();
    }
  });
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

  const retention: Retention = { all: new Set(), idle: new Set(), trimming: false };
  if (connectionHalted(connection)) return retention;
  const unsub = connection.state.subscribe(() => {
    if (!connectionHalted(connection)) return;
    for (const dispose of retention.all) dispose();
    unsub();
    retentions.delete(connection);
  });
  retentions.set(connection, retention);
  return retention;
}

type OpenStream<T> = (signal: AbortSignal, last: T | undefined) => AsyncIterable<T>;

type Idle<T> =
  | { readonly kind: "open" }
  | { readonly kind: "none" }
  | { readonly kind: "parked"; readonly parkable: (last: T) => boolean };

interface Follow<T> {
  readonly update: (data: T) => void;
  readonly end: (message: string | undefined) => void;
}

function follow<T>(
  openStream: (signal: AbortSignal) => AsyncIterable<T>,
  shown: T | undefined,
  { update, end }: Follow<T>,
): () => void {
  const controller = new AbortController();
  void (async () => {
    let last: { readonly data: T } | undefined = shown === undefined ? undefined : { data: shown };
    try {
      for await (const snapshot of openStream(controller.signal)) {
        if (controller.signal.aborted) return;
        if (last !== undefined && sameJSON(last.data, snapshot)) continue;
        last = { data: snapshot };
        update(snapshot);
      }
      if (!controller.signal.aborted) end(undefined);
    } catch (cause: unknown) {
      if (controller.signal.aborted) return;
      end(cause instanceof Error ? cause.message : String(cause));
    }
  })();
  return () => controller.abort();
}

interface SharedEntry<T> {
  state: FeedState<T>;
  readonly listeners: Set<() => void>;
  readonly dispose: () => void;
  readonly park: () => void;
  readonly restart: () => void;
  opening: OpenStream<T>;
  idleTimer: ReturnType<typeof setTimeout> | undefined;
  ended: boolean;
  disposed: boolean;
  parked: boolean;
}

interface FeedPool<T> {
  read(connection: Connection, streamKey: string): FeedState<T> | undefined;
  subscribe(
    connection: Connection,
    streamKey: string,
    openStream: OpenStream<T>,
    onChange: () => void,
  ): () => void;
}

function createFeedPool<T>(idle: Idle<T> = { kind: "open" }): FeedPool<T> {
  const byConnection = new WeakMap<Connection, Map<string, SharedEntry<T>>>();

  const open = (
    entries: Map<string, SharedEntry<T>>,
    retention: Retention,
    streamKey: string,
    openStream: OpenStream<T>,
  ): SharedEntry<T> => {
    let stop: () => void = () => undefined;
    const set = (state: FeedState<T>): void => {
      entry.state = state;
      for (const listener of entry.listeners) listener();
    };
    const start = (): void => {
      stop();
      const shown = entry.state.status === "ready" ? entry.state.data : undefined;
      stop = follow((signal) => entry.opening(signal, shown), shown, {
        update: (data) => {
          if (!entry.parked) return set({ status: "ready", data });
          if (!parkable(data)) return entry.dispose();
          entry.state = { status: "ready", data };
          start();
        },
        end: (message) => {
          if (entry.parked) return entry.dispose();
          entry.ended = true;
          if (message !== undefined) set({ status: "error", message });
          else if (entry.state.status === "loading") set({ status: "error", message: ENDED_EMPTY });
          if (entry.listeners.size === 0) entry.dispose();
        },
      });
    };
    const entry: SharedEntry<T> = {
      state: LOADING,
      listeners: new Set(),
      opening: openStream,
      idleTimer: undefined,
      ended: false,
      disposed: false,
      parked: false,
      dispose: () => {
        if (entry.disposed) return;
        entry.disposed = true;
        clearTimeout(entry.idleTimer);
        retention.idle.delete(entry.dispose);
        retention.all.delete(entry.dispose);
        if (entry.listeners.size === 0 && entries.get(streamKey) === entry) {
          entries.delete(streamKey);
        }
        stop();
      },
      park: () => {
        if (entry.disposed || entry.parked || entry.listeners.size > 0) return;
        const { state } = entry;
        if (state.status !== "ready" || !parkable(state.data)) return entry.dispose();
        entry.parked = true;
        start();
      },
      restart: () => {
        entry.ended = false;
        set(LOADING);
        start();
      },
    };
    start();
    entries.set(streamKey, entry);
    retention.all.add(entry.dispose);
    return entry;
  };

  const parkable = (last: T): boolean => idle.kind === "parked" && idle.parkable(last);

  return {
    read(connection, streamKey) {
      return byConnection.get(connection)?.get(streamKey)?.state;
    },
    subscribe(connection, streamKey, openStream, onChange) {
      let entries = byConnection.get(connection);
      if (entries === undefined) {
        entries = new Map();
        byConnection.set(connection, entries);
      }
      const retention = retentionFor(connection);
      let entry = entries.get(streamKey);
      if (entry === undefined) {
        entry = open(entries, retention, streamKey, openStream);
      } else {
        entry.opening = openStream;
        clearTimeout(entry.idleTimer);
        entry.idleTimer = undefined;
        retention.idle.delete(entry.dispose);
        entry.parked = false;
        if (entry.ended) entry.restart();
      }

      const active = entry;
      active.listeners.add(onChange);

      return () => {
        active.listeners.delete(onChange);
        if (active.listeners.size > 0) return;
        if (active.disposed) {
          if (entries.get(streamKey) === active) entries.delete(streamKey);
          return;
        }
        if (idle.kind === "none" || active.ended || connectionHalted(connection)) {
          return active.dispose();
        }
        retention.idle.add(active.dispose);
        active.idleTimer = setTimeout(active.dispose, IDLE_RETENTION_MS);
        unref(active.idleTimer);
        if (idle.kind === "parked") queueMicrotask(active.park);
        trimAfterCommit(retention);
      };
    },
  };
}

function useSharedSnapshotFeed<T>(
  pool: FeedPool<T>,
  connection: Connection,
  streamKey: string | undefined,
  openStream: OpenStream<T>,
  attempt = 0,
): FeedState<T> {
  const subscribe = useCallback(
    (onChange: () => void) =>
      streamKey === undefined
        ? () => undefined
        : // oxlint-disable-next-line react/memo-dependencies -- streamKey and connection name the watch, and a new attempt subscribes again.
          pool.subscribe(connection, streamKey, openStream, onChange),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the callback never reads attempt, but a new one must subscribe again.
    [pool, connection, streamKey, attempt],
  );
  const read = (): FeedState<T> =>
    streamKey === undefined ? IDLE : (pool.read(connection, streamKey) ?? LOADING);
  return useSyncExternalStore(subscribe, read, read);
}

const chatsPool = createFeedPool<ChatsListChange & { readonly limit: number }>({ kind: "none" });
const turnsPool = createFeedPool<ChatsChange>({
  kind: "parked",
  parkable: (last) => last.sequence !== undefined && !last.runs.some(runIsActive),
});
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
  return follow(openStream, undefined, {
    update: (data) => onUpdate({ status: "ready", data }),
    end: (message) => {
      if (message !== undefined) onUpdate({ status: "error", message });
    },
  });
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

/**
 * The chats list's first `limit` root chats, from `chats.watch`. Raising the limit keeps the rows
 * held until the longer list arrives. The watch stops as soon as its last reader unmounts.
 */
export function useChatsFeed(
  connection: Connection,
  limit = 50,
): FeedState<ChatsListChange & { readonly limit: number }> {
  return useSharedSnapshotFeed(chatsPool, connection, `chats.watch:${String(limit)}`, (signal) =>
    limitedChats(connection, limit, signal),
  );
}

const WARM_HOLD_MS = 3000;

function turnsKey(chatId: IdChat, brief: boolean): string {
  return `turns.watch:${chatId}${brief ? ":brief" : ""}`;
}

function openTurns(
  connection: Connection,
  chatId: IdChat,
  brief: boolean,
): OpenStream<ChatsChange> {
  return (signal, last) =>
    connection.watch(
      "turns.watch",
      {
        chat: chatId,
        ...(brief ? { brief } : {}),
        ...(last?.sequence === undefined ? {} : { after: last.sequence }),
      },
      { signal },
    );
}

/**
 * A chat's latest turns, from `turns.watch`. A new `attempt` starts the watch again from loading,
 * as trying again does after the watch ended in an error. `brief` reads the turns as
 * {@linkcode WorkReadOptions} describes.
 *
 * When the last reader unmounts and no run in the chat is active, the feed keeps its last
 * snapshot and watches only for what comes after its sequence. A change that starts a run, or the
 * watch ending, drops it, so a screen that comes back then loads the chat afresh.
 */
export function useTurnsFeed(
  connection: Connection,
  chatId: IdChat | undefined,
  attempt = 0,
  { brief = false }: WorkReadOptions = {},
): FeedState<ChatsChange> {
  return useSharedSnapshotFeed(
    turnsPool,
    connection,
    chatId === undefined ? undefined : turnsKey(chatId, brief),
    openTurns(connection, chatId ?? "", brief),
    attempt,
  );
}

/**
 * Opens a chat's {@linkcode useTurnsFeed} before its screen mounts, such as when the person
 * points at its row, so the screen draws the chat's rows in its first frame. The feed is held for
 * 3 s, or until the returned function lets it go. If no screen reads it by then, it is treated
 * like a chat the person left.
 */
export function warmTurnsFeed(
  connection: Connection,
  chatId: IdChat,
  { brief = false }: WorkReadOptions = {},
): () => void {
  const release = turnsPool.subscribe(
    connection,
    turnsKey(chatId, brief),
    openTurns(connection, chatId, brief),
    () => undefined,
  );
  let held = true;
  const letGo = (): void => {
    if (!held) return;
    held = false;
    clearTimeout(timer);
    release();
  };
  const timer = setTimeout(letGo, WARM_HOLD_MS);

  unref(timer);
  return letGo;
}

/**
 * How {@linkcode useTurnsFeed}, {@linkcode warmTurnsFeed}, {@linkcode useWorkFeed} and
 * {@linkcode useTurnSteps} read a turn's steps.
 */
export interface WorkReadOptions {
  /**
   * Read the steps as the server sends them with `brief`. Each tool call's step says what the call
   * was and how it ended, without its output, the files it wrote, the images it returned or the
   * calls made inside it other than those that delegate. Live thinking and tool output carry only
   * their kind. This is enough for a transcript that doesn't open the calls, and a page holds far
   * more steps.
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
  return useSharedSnapshotFeed(workPool, connection, key, (signal) =>
    connection.watch(
      "work.watch",
      { chat: chatId ?? "", turn: turnId ?? "", ...(brief ? { brief } : {}) },
      { signal },
    ),
  );
}

/** What waits on the owner across chats, from `activity.watch`. */
export function useActivityFeed(connection: Connection): FeedState<ActivityListed> {
  return useSharedSnapshotFeed(activityPool, connection, "activity.watch", (signal) =>
    connection.watch("activity.watch", {}, { signal }),
  );
}

/** A chat's terminals, where the jobs its agent ran in the background live. */
export function useTerminalsFeed(
  connection: Connection,
  chatId: IdChat | undefined,
): FeedState<TerminalsListed> {
  const key = chatId === undefined ? undefined : `terminals.watch:${chatId}`;
  return useSharedSnapshotFeed(terminalsPool, connection, key, (signal) =>
    connection.watch("terminals.watch", { chat: chatId }, { signal }),
  );
}

/** A chat's canvases, from `canvas.watch`. */
export function useCanvasesFeed(
  connection: Connection,
  chatId: IdChat | undefined,
): FeedState<CanvasCanvases> {
  const key = chatId === undefined ? undefined : `canvas.watch:${chatId}`;
  return useSharedSnapshotFeed(canvasesPool, connection, key, (signal) =>
    connection.watch("canvas.watch", { chat: chatId ?? "" }, { signal }),
  );
}

/** The providers and models, from `models.watch`. */
export function useModelsFeed(connection: Connection): FeedState<ModelsView> {
  return useSharedSnapshotFeed(modelsPool, connection, "models.watch", (signal) =>
    connection.watch("models.watch", {}, { signal }),
  );
}

/** What a folder brings to a chat: skills, commands and instructions, from `catalog.watch`. */
export function useCatalogFeed(
  connection: Connection,
  folder: string | undefined,
): FeedState<ResourcesCatalog> {
  const key = folder === undefined ? undefined : `catalog.watch:${folder}`;
  return useSharedSnapshotFeed(catalogPool, connection, key, (signal) =>
    connection.watch("catalog.watch", { folder }, { signal }),
  );
}

/** What a folder brings to a chat, or, with no folder, only what the home brings. */
export function useFolderOrHomeCatalogFeed(
  connection: Connection,
  folder: string | undefined,
): FeedState<ResourcesCatalog> {
  const key = `catalog.watch:${folder ?? "~"}`;
  return useSharedSnapshotFeed(catalogPool, connection, key, (signal) =>
    connection.watch("catalog.watch", folder === undefined ? {} : { folder }, { signal }),
  );
}

/** The server's settings, from `settings.watch`. */
export function useSettingsFeed(connection: Connection): FeedState<Events<"settings.watch">> {
  const key = "settings.watch";
  return useSharedSnapshotFeed(settingsPool, connection, key, (signal) =>
    connection.watch("settings.watch", {}, { signal }),
  );
}

/** The owner's workspaces, from `workspaces.watch`. */
export function useWorkspacesFeed(connection: Connection): FeedState<WorkspacesWorkspaceList> {
  return useSharedSnapshotFeed(workspacesPool, connection, "workspaces.watch", (signal) =>
    connection.watch("workspaces.watch", {}, { signal }),
  );
}

/** A folder's git status, from `git.watch`. */
export function useGitFeed(
  connection: Connection,
  folder: string | undefined,
): FeedState<WorkspaceChange> {
  const key = folder === undefined ? undefined : `git.watch:${folder}`;
  return useSharedSnapshotFeed(gitPool, connection, key, (signal) =>
    connection.watch("git.watch", { folder: folder ?? "" }, { signal }),
  );
}
