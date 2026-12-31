import type { Connection, ConnectionState, ServerInfo } from "../connect/index.ts";
import type {
  ActivityListed,
  CanvasCanvases,
  ChatsChange,
  ChatsListChange,
  ChatsRow,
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
import { ServerError } from "../server/client.ts";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { whenSeen } from "./when-seen.ts";

export type FeedState<T> =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly last?: T }
  | { readonly status: "ready"; readonly data: T }
  | { readonly status: "error"; readonly message: string; readonly last?: T };

/** What a feed shows: its data, or what it last had while it can't be followed. */
export function feedShown<T>(feed: FeedState<T>): T | undefined {
  switch (feed.status) {
    case "idle":
      return undefined;
    case "ready":
      return feed.data;
    case "loading":
    case "error":
      return feed.last;
    default:
      return feed satisfies never;
  }
}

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

// WARNING: a patch is by position, so a chat moving to the top rebuilds every row it passes.
function keepRows<Row extends { readonly id: string }>(
  last: readonly Row[] | undefined,
  next: readonly Row[],
): Row[] {
  const kept = new Map(last?.map((row) => [row.id, row]));

  return next.map((row) => {
    const before = kept.get(row.id);

    return before !== undefined && sameJSON(before, row) ? before : row;
  });
}

const IDLE_RETENTION_MS = 5 * 60_000;
const MAX_RETAINED_IDLE = 16;
const MAX_KEPT = 128;
const FAILED_RETRY_MS = 5000;
const ENDED_EMPTY = "The watch ended before it sent anything.";

type Retained = Pick<SharedEntry<never>, "listeners" | "dispose" | "restart" | "forget">;

interface Retention {
  readonly all: Set<Retained>;
  readonly idle: Set<Retained>;
  readonly kept: Set<Retained>;
  readonly failed: Set<Retained>;
}

function trim(entries: ReadonlySet<Retained>, most: number): void {
  for (const entry of entries) {
    if (entries.size <= most) return;
    entry.dispose();
  }
}

function trimAfterCommit(retention: Retention): void {
  queueMicrotask(() => {
    trim(retention.idle, MAX_RETAINED_IDLE);
    trim(retention.kept, MAX_KEPT);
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

  const retention: Retention = {
    all: new Set(),
    idle: new Set(),
    kept: new Set(),
    failed: new Set(),
  };
  if (connectionHalted(connection)) return retention;
  const serving = (): ServerInfo | undefined => {
    const state = connection.state.get();

    return state.kind === "open" ? state.server : undefined;
  };
  let served = serving();
  const unsub = connection.state.subscribe(() => {
    const now = serving();

    if (now !== undefined && now !== served) {
      if (served !== undefined) {
        const lost = now.id === served.id ? retention.failed : retention.all;

        for (const entry of lost) {
          if (now.id !== served.id) entry.forget();
          if (entry.listeners.size > 0) entry.restart();
          else entry.dispose();
        }
      }
      served = now;
    }
    if (!connectionHalted(connection)) return;
    for (const entry of retention.all) entry.dispose();
    unsub();
    retentions.delete(connection);
  });
  retentions.set(connection, retention);
  return retention;
}

type OpenStream<T> = (
  connection: Connection,
  target: string,
  signal: AbortSignal,
  last: T | undefined,
) => AsyncIterable<T>;

type Idle = "open" | "none" | "kept";

type Paint = "always" | "seen";

interface PoolRules<T> {
  readonly idle?: Idle;
  readonly paint?: Paint;
  readonly sequence?: (data: T) => number;
  readonly retries?: "passing" | "every";
}

interface Follow<T> {
  readonly update: (data: T) => void;
  readonly end: (failure: FeedFailure | undefined) => void;
}

interface FeedFailure {
  readonly message: string;
  readonly passing: boolean;
}

function feedFailure(cause: unknown): FeedFailure {
  return {
    message: cause instanceof Error ? cause.message : String(cause),
    passing:
      cause instanceof ServerError &&
      (cause.code === "internal" || cause.code === "unknown" || cause.code === "unavailable"),
  };
}

function follow<T>(
  openStream: (signal: AbortSignal) => AsyncIterable<T>,
  shown: () => T | undefined,
  { update, end }: Follow<T>,
): () => void {
  const controller = new AbortController();
  void (async () => {
    try {
      for await (const snapshot of openStream(controller.signal)) {
        if (controller.signal.aborted) return;
        const last = shown();
        if (last !== undefined && sameJSON(last, snapshot)) continue;
        update(snapshot);
      }
      if (!controller.signal.aborted) end(undefined);
    } catch (cause: unknown) {
      if (controller.signal.aborted) return;
      end(feedFailure(cause));
    }
  })();
  return () => controller.abort();
}

interface SharedEntry<T> {
  state: FeedState<T>;
  stream: "closed" | "open" | "ended";
  readonly listeners: Set<() => void>;
  readonly write: (data: T, from: "read" | "watch") => void;
  readonly dispose: () => void;
  readonly rest: () => void;
  readonly resume: () => void;
  readonly restart: () => void;
  readonly forget: () => void;
  idleTimer: ReturnType<typeof setTimeout> | undefined;
}

interface FeedPool<T> {
  peek(
    connection: Connection,
    target: string,
  ): Pick<SharedEntry<T>, "state" | "stream"> | undefined;
  put(connection: Connection, target: string, data: T): void;
  subscribe(connection: Connection, target: string, onChange: () => void): () => void;
}

function createFeedPool<T>(
  openStream: OpenStream<T>,
  { idle = "open", paint = "always", sequence = () => 0, retries = "passing" }: PoolRules<T> = {},
): FeedPool<T> {
  const byConnection = new WeakMap<Connection, Map<string, SharedEntry<T>>>();

  const create = (
    connection: Connection,
    entries: Map<string, SharedEntry<T>>,
    retention: Retention,
    target: string,
  ): SharedEntry<T> => {
    let stop: () => void = () => undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const announce = (): void => {
      for (const listener of entry.listeners) listener();
    };
    const set = (state: FeedState<T>): void => {
      entry.state = state;
      announce();
    };
    const held = (): T | undefined =>
      entry.state.status === "ready" ? entry.state.data : undefined;
    const keeping = (): { readonly last?: T } => {
      const last = feedShown(entry.state);

      return last === undefined ? {} : { last };
    };
    const start = (): void => {
      stop();
      clearTimeout(retry);
      entry.stream = "open";
      stop = follow((signal) => openStream(connection, target, signal, held()), held, {
        update: (data) => entry.write(data, "watch"),
        end: (failure) => {
          entry.stream = "ended";
          if (failure !== undefined) {
            retention.failed.add(entry);
            set({ status: "error", message: failure.message, ...keeping() });
            if ((failure.passing || retries === "every") && entry.listeners.size > 0) {
              retry = setTimeout(start, FAILED_RETRY_MS);
              unref(retry);
            }
          } else if (entry.state.status === "loading") {
            set({ status: "error", message: ENDED_EMPTY });
          }
          if (entry.listeners.size === 0) entry.dispose();
        },
      });
    };
    const entry: SharedEntry<T> = {
      state: LOADING,
      stream: "closed",
      listeners: new Set(),
      idleTimer: undefined,
      write: (data, from) => {
        const last = held();
        if (last !== undefined) {
          const ahead = sequence(data) - sequence(last);
          if (ahead < 0 || (ahead === 0 && from === "read")) return;
        }
        retention.failed.delete(entry);
        entry.state = { status: "ready", data };
        if (last === undefined || paint === "always") announce();
        else whenSeen(announce);
        if (idle === "kept") entry.rest();
      },
      dispose: () => {
        clearTimeout(entry.idleTimer);
        clearTimeout(retry);
        for (const set of [retention.all, retention.idle, retention.kept, retention.failed]) {
          set.delete(entry);
        }
        if (entry.listeners.size === 0 && entries.get(target) === entry) entries.delete(target);
        stop();
      },
      rest: () => {
        const left = entries.get(target) === entry && entry.listeners.size === 0;
        if (!left || held() === undefined) return;
        stop();
        entry.stream = "closed";
        clearTimeout(entry.idleTimer);
        retention.idle.delete(entry);
        retention.kept.delete(entry);
        retention.kept.add(entry);
        trimAfterCommit(retention);
      },
      resume: () => {
        clearTimeout(entry.idleTimer);
        retention.idle.delete(entry);
        retention.kept.delete(entry);
        if (entry.stream === "ended") entry.restart();
        else if (entry.stream === "closed") start();
      },
      restart: () => {
        retention.failed.delete(entry);
        const kept = keeping();
        set(kept.last === undefined ? LOADING : { status: "loading", ...kept });
        start();
      },
      forget: () => {
        entry.state = LOADING;
      },
    };
    entries.set(target, entry);
    retention.all.add(entry);
    return entry;
  };

  const entryFor = (connection: Connection, target: string): SharedEntry<T> => {
    let entries = byConnection.get(connection);
    if (entries === undefined) {
      entries = new Map();
      byConnection.set(connection, entries);
    }

    return entries.get(target) ?? create(connection, entries, retentionFor(connection), target);
  };

  return {
    peek(connection, target) {
      return byConnection.get(connection)?.get(target);
    },
    put(connection, target, data) {
      entryFor(connection, target).write(data, "read");
    },
    subscribe(connection, target, onChange) {
      const entry = entryFor(connection, target);
      entry.resume();
      entry.listeners.add(onChange);

      return () => {
        entry.listeners.delete(onChange);
        if (entry.listeners.size > 0) return;
        if (idle === "none" || entry.stream === "ended" || connectionHalted(connection)) {
          return entry.dispose();
        }
        const retention = retentionFor(connection);
        retention.idle.add(entry);
        entry.idleTimer = setTimeout(entry.dispose, IDLE_RETENTION_MS);
        unref(entry.idleTimer);
        if (idle === "kept") queueMicrotask(entry.rest);
        trimAfterCommit(retention);
      };
    },
  };
}

function useSharedSnapshotFeed<T>(
  pool: FeedPool<T>,
  connection: Connection,
  target: string | undefined,
  attempt = 0,
): FeedState<T> {
  const subscribe = useCallback(
    (onChange: () => void) =>
      target === undefined ? () => undefined : pool.subscribe(connection, target, onChange),
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/memo-dependencies -- the callback never reads attempt, but a new one must subscribe again.
    [pool, connection, target, attempt],
  );
  const read = (): FeedState<T> =>
    target === undefined ? IDLE : (pool.peek(connection, target)?.state ?? LOADING);
  return useSyncExternalStore(subscribe, read, read);
}

const EVERYTHING = "";

function createTurnsPool(form: { readonly brief?: true }): FeedPool<ChatsChange> {
  return createFeedPool(
    (connection, chat, signal, last) =>
      connection.watch(
        "turns.watch",
        { chat, ...form, ...(last?.sequence === undefined ? {} : { after: last.sequence }) },
        { signal },
      ),
    { idle: "kept", paint: "seen", sequence: (change) => Number(change.sequence) },
  );
}

function createWorkPool(form: { readonly brief?: true }): FeedPool<ChatsWorkChange> {
  return createFeedPool(
    (connection, target, signal) => {
      const [chat = "", turn = ""] = target.split(" ");

      return connection.watch("work.watch", { chat, turn, ...form }, { signal });
    },
    { paint: "seen" },
  );
}

type LimitedChats = ChatsListChange & { readonly limit: number };

const chatsPool = createFeedPool<LimitedChats>(
  (connection, limit, signal) => limitedChats(connection, Number(limit), signal),
  { idle: "none" },
);
const turnsPools = { whole: createTurnsPool({}), brief: createTurnsPool({ brief: true }) };
const workPools = { whole: createWorkPool({}), brief: createWorkPool({ brief: true }) };
const activityPool = createFeedPool<ActivityListed>((connection, _, signal) =>
  listedActivity(connection, signal),
);
const terminalsPool = createFeedPool<TerminalsListed>((connection, chat, signal) =>
  connection.watch("terminals.watch", { chat }, { signal }),
);
const canvasesPool = createFeedPool<CanvasCanvases>((connection, chat, signal) =>
  connection.watch("canvas.watch", { chat }, { signal }),
);
const modelsPool = createFeedPool<ModelsView>((connection, _, signal) =>
  connection.watch("models.watch", {}, { signal }),
);
const catalogPool = createFeedPool<ResourcesCatalog>((connection, folder, signal) =>
  connection.watch("catalog.watch", { folder }, { signal }),
);
const homeCatalogPool = createFeedPool<ResourcesCatalog>((connection, _, signal) =>
  connection.watch("catalog.watch", {}, { signal }),
);
const settingsPool = createFeedPool<Events<"settings.watch">>((connection, _, signal) =>
  connection.watch("settings.watch", {}, { signal }),
);
const workspacesPool = createFeedPool<WorkspacesWorkspaceList>((connection, _, signal) =>
  connection.watch("workspaces.watch", {}, { signal }),
);
const gitPool = createFeedPool<WorkspaceChange>(
  (connection, folder, signal) => connection.watch("git.watch", { folder }, { signal }),
  { retries: "every" },
);

export function subscribeSnapshot<T>(
  openStream: (signal: AbortSignal) => AsyncIterable<T>,
  onUpdate: (state: FeedState<T>) => void,
): () => void {
  let last: T | undefined;

  return follow(openStream, () => last, {
    update: (data) => {
      last = data;
      onUpdate({ status: "ready", data });
    },
    end: (failure) => {
      if (failure !== undefined) onUpdate({ status: "error", message: failure.message });
    },
  });
}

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
): AsyncIterable<LimitedChats> {
  let last: LimitedChats | undefined;
  for await (const snapshot of connection.watch("chats.watch", { limit }, { signal })) {
    last = {
      ...snapshot,
      limit,
      chats: keepRows(last?.chats, snapshot.chats),
      ...(snapshot.pinned && { pinned: keepRows(last?.pinned, snapshot.pinned) }),
    };
    yield last;
  }
}

async function* listedActivity(
  connection: Connection,
  signal: AbortSignal,
): AsyncIterable<ActivityListed> {
  let last: ActivityListed | undefined;
  for await (const snapshot of connection.watch("activity.watch", {}, { signal })) {
    last = { ...snapshot, records: keepRows(last?.records, snapshot.records) };
    yield last;
  }
}

export function useChatsFeed(connection: Connection, limit = 50): FeedState<LimitedChats> {
  return useSharedSnapshotFeed(chatsPool, connection, String(limit));
}

export interface WorkReadOptions {
  readonly brief?: boolean;
}

export function useTurnsFeed(
  connection: Connection,
  chatId: IdChat | undefined,
  attempt = 0,
  { brief = false }: WorkReadOptions = {},
): FeedState<ChatsChange> {
  const pool = brief ? turnsPools.brief : turnsPools.whole;

  return useSharedSnapshotFeed(pool, connection, chatId, attempt);
}

export function turnsLag(connection: Connection, row: ChatsRow): number {
  const held = turnsPools.whole.peek(connection, row.id);
  if (held?.stream === "open") return 0;
  if (held?.state.status !== "ready") return Infinity;
  const { sequence, read_through: read, turns } = held.state.data;
  const lag = Number(row.sequence) - Number(sequence);
  if (lag > 0 || row.unread === true) return lag;

  return turns.some((turn) => Number(turn.answer?.sequence) > Number(read)) ? 1 : 0;
}

export async function readTurns(
  connection: Connection,
  chat: IdChat,
  signal: AbortSignal,
): Promise<void> {
  turnsPools.whole.put(connection, chat, await connection.call("chats.read", { chat }, { signal }));
}

const WARM_HOLD_MS = 3000;

export function warmTurnsFeed(
  connection: Connection,
  chatId: IdChat,
  { brief = false }: WorkReadOptions = {},
): void {
  const pool = brief ? turnsPools.brief : turnsPools.whole;

  unref(
    setTimeout(
      pool.subscribe(connection, chatId, () => undefined),
      WARM_HOLD_MS,
    ),
  );
}

export function useWorkFeed(
  connection: Connection,
  chatId: IdChat | undefined,
  turnId: IdEntry | undefined,
  { brief = false }: WorkReadOptions = {},
): FeedState<ChatsWorkChange> {
  const pool = brief ? workPools.brief : workPools.whole;
  const target = chatId === undefined || turnId === undefined ? undefined : `${chatId} ${turnId}`;

  return useSharedSnapshotFeed(pool, connection, target);
}

export function useActivityFeed(connection: Connection): FeedState<ActivityListed> {
  return useSharedSnapshotFeed(activityPool, connection, EVERYTHING);
}

export function useTerminalsFeed(
  connection: Connection,
  chatId: IdChat | undefined,
): FeedState<TerminalsListed> {
  return useSharedSnapshotFeed(terminalsPool, connection, chatId);
}

export function useCanvasesFeed(
  connection: Connection,
  chatId: IdChat | undefined,
): FeedState<CanvasCanvases> {
  return useSharedSnapshotFeed(canvasesPool, connection, chatId);
}

export function useModelsFeed(connection: Connection): FeedState<ModelsView> {
  return useSharedSnapshotFeed(modelsPool, connection, EVERYTHING);
}

export function useCatalogFeed(
  connection: Connection,
  folder: string | undefined,
): FeedState<ResourcesCatalog> {
  return useSharedSnapshotFeed(catalogPool, connection, folder);
}

export function useFolderOrHomeCatalogFeed(
  connection: Connection,
  folder: string | undefined,
): FeedState<ResourcesCatalog> {
  const pool = folder === undefined ? homeCatalogPool : catalogPool;

  return useSharedSnapshotFeed(pool, connection, folder ?? EVERYTHING);
}

export function useSettingsFeed(connection: Connection): FeedState<Events<"settings.watch">> {
  return useSharedSnapshotFeed(settingsPool, connection, EVERYTHING);
}

export function useWorkspacesFeed(connection: Connection): FeedState<WorkspacesWorkspaceList> {
  return useSharedSnapshotFeed(workspacesPool, connection, EVERYTHING);
}

export function useGitFeed(
  connection: Connection,
  folder: string | undefined,
  attempt = 0,
): FeedState<WorkspaceChange> {
  return useSharedSnapshotFeed(gitPool, connection, folder, attempt);
}
