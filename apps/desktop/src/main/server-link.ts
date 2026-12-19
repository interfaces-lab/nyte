import { open } from "@nyte-ai/sdk/connect";
import type { Connection } from "@nyte-ai/sdk/connect";
import { first } from "@nyte-ai/sdk/server";
import type { ActivityRecord, ChatsRow, Serving, SettingsSetting } from "@nyte-ai/sdk/server";
import { localSocket } from "@nyte-ai/sdk/server/node";
import type { ServerActivity } from "../shared/update-state.ts";

/**
 * What the main process knows of the server it follows. The Dock, the system notifications and
 * the menu bar icon read it.
 */
export interface ServerSnapshot {
  /** Whether the connection is open and every feed has sent its first event. */
  readonly connected: boolean;
  /** The server's version while connected. */
  readonly version: string | undefined;
  /** The server's build ID while connected. */
  readonly build: string | undefined;
  /** The chats `chats.watch` lists, pinned ones included, each once. */
  readonly rows: readonly ChatsRow[];
  /** The records `activity.watch` lists. */
  readonly records: readonly ActivityRecord[];
  /** The settings `settings.watch` lists. */
  readonly settings: readonly SettingsSetting[];
}

/** The main process's link to the server, as {@link followServer} returns it. */
export interface ServerLink {
  /** The one connection the main process holds. It reconnects on its own after a drop. */
  readonly connection: Connection;
  /** Returns the latest snapshot. */
  snapshot(): ServerSnapshot;
  /** Calls `listener` with every new snapshot. Returns a function that unsubscribes. */
  subscribe(listener: (snapshot: ServerSnapshot) => void): () => void;
  /**
   * Returns the connection while the snapshot is connected, or `undefined` otherwise. Use it for a
   * call that shouldn't wait for the server to come back.
   */
  server(): Connection | undefined;
  /** Stops the feeds and closes the connection. */
  stop(): void;
}

/** The snapshot while the server isn't connected: no version, and empty feeds. */
export const OFFLINE: ServerSnapshot = {
  connected: false,
  version: undefined,
  build: undefined,
  rows: [],
  records: [],
  settings: [],
};

const FEEDS = 3;

/**
 * Follows the server on `socketPath` over one connection that reconnects on its own. The
 * connection also answers the server's calls to the services in `serving`, such as the browser.
 *
 * It watches `chats.watch`, `activity.watch` and `settings.watch`, and each event replaces what
 * that feed lists. The snapshot reads as connected only once the connection is open and every feed
 * has sent its first event, so what was already there is never mistaken for news. It goes back to
 * {@linkcode OFFLINE} when the connection drops.
 */
export function followServer(socketPath: string, serving: Serving = {}): ServerLink {
  const connection = open(localSocket(socketPath), { serving });
  const stopped = new AbortController();
  const listeners = new Set<(snapshot: ServerSnapshot) => void>();
  const read = new Set<string>();
  let current = OFFLINE;

  const publish = (next: Partial<ServerSnapshot>): void => {
    const state = connection.state.get();
    const connected = state.kind === "open" && read.size === FEEDS;

    current = {
      ...current,
      ...next,
      connected,
      version: connected ? state.server.version : undefined,
      build: connected ? state.server.build : undefined,
    };
    for (const listener of listeners) listener(current);
  };

  connection.state.subscribe(() => {
    if (connection.state.get().kind !== "open") {
      if (read.size === 0 && !current.connected) return;
      read.clear();
      current = OFFLINE;
    }
    publish({});
  });

  const follow = <T>(
    events: AsyncIterable<T>,
    feed: string,
    take: (event: T) => Partial<ServerSnapshot>,
  ): void => {
    void (async () => {
      for await (const event of events) {
        read.add(feed);
        publish(take(event));
      }
    })().catch(() => undefined);
  };
  const options = { signal: stopped.signal };

  follow(connection.watch("chats.watch", {}, options), "chats", (event) => ({
    rows: [
      ...new Map([...(event.pinned ?? []), ...event.chats].map((row) => [row.id, row])).values(),
    ],
  }));
  follow(connection.watch("activity.watch", {}, options), "activity", (event) => ({
    records: event.records,
  }));
  follow(connection.watch("settings.watch", {}, options), "settings", (event) => ({
    settings: event.settings,
  }));

  return {
    connection,
    snapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    server: () => (current.connected ? connection : undefined),
    stop() {
      stopped.abort();
      connection.close();
    },
  };
}

/** A switch the server declares, read as its value, else its default, else `fallback`. */
export function readSwitch(
  settings: readonly SettingsSetting[],
  id: string,
  fallback: boolean,
): boolean {
  const setting = settings.find((entry) => entry.id === id);
  const value: unknown = setting?.value ?? setting?.default;

  return typeof value === "boolean" ? value : fallback;
}

/** Whether a chat's run is working now: running, or stopping on its way out. */
export function runWorking(row: Pick<ChatsRow, "status">): boolean {
  return row.status === "running" || row.status === "stopping";
}

const ACTIVITY_MS = 15_000;

/**
 * Counts what is working on the server now: chats with a run going, and terminal commands still
 * running. Waits up to 15 seconds for the connection to open and both feeds to answer, then
 * rejects.
 */
export async function readActivity(connection: Connection): Promise<ServerActivity> {
  const watching = new AbortController();
  const signal = AbortSignal.any([watching.signal, AbortSignal.timeout(ACTIVITY_MS)]);
  const listed = connection.watch("chats.watch", {}, { signal })[Symbol.asyncIterator]();

  try {
    const chats = await listed.next();
    const rows = chats.done === true ? [] : [...(chats.value.pinned ?? []), ...chats.value.chats];
    const { terminals } = await first(connection, "terminals.watch", {}, { signal });

    return {
      runs: new Set(rows.filter(runWorking).map((row) => row.id)).size,
      jobs: terminals.filter((terminal) => terminal.busy && terminal.exit === undefined).length,
    };
  } finally {
    watching.abort();
  }
}
