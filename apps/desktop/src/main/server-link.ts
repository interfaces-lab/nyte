import { open } from "@nyte-ai/sdk/connect";
import type { Connection } from "@nyte-ai/sdk/connect";
import { first } from "@nyte-ai/sdk/server";
import type { ActivityRecord, ChatsRow, Serving, SettingsSetting } from "@nyte-ai/sdk/server";
import { localSocket } from "@nyte-ai/sdk/server/node";
import type { ServerActivity } from "../shared/update-state.ts";

/** What main knows of the server it follows: the feeds the Dock, alerts and the menu bar icon read. */
export interface ServerSnapshot {
  readonly connected: boolean;
  readonly version: string | undefined;
  readonly build: string | undefined;
  readonly rows: readonly ChatsRow[];
  readonly records: readonly ActivityRecord[];
  readonly settings: readonly SettingsSetting[];
}

export interface ServerLink {
  /** The one connection main holds, open or on its way back. */
  readonly connection: Connection;
  snapshot(): ServerSnapshot;
  subscribe(listener: (snapshot: ServerSnapshot) => void): () => void;
  /** The connection while it is open, for a call that shouldn't wait for it. */
  server(): Connection | undefined;
  stop(): void;
}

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
 * Follows the server on `socketPath` over one connection that reconnects on its own and answers
 * the services in `serving`. It watches `chats.watch`, `activity.watch` and `settings.watch`, each
 * event replacing what it lists. The snapshot reads as connected once the connection is open and
 * every feed has sent its first event, so what waited before is never read as news, and goes back
 * to {@linkcode OFFLINE} when the connection drops.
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
 * What works on the server now: chats with a run going, and terminal commands still running.
 * It waits for the connection to open, up to 15 s.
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
