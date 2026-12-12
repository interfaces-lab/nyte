import { setTimeout as sleep } from "node:timers/promises";
import type { ActivityRecord, ChatsRow, Server, SettingsSetting } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import type { ServerActivity } from "../shared/update-state.ts";

/** What main knows of the server it follows: the feeds the Dock, the menu bar icon and keep-awake read. */
export interface ServerSnapshot {
  readonly connected: boolean;
  readonly version: string | undefined;
  readonly build: string | undefined;
  readonly rows: readonly ChatsRow[];
  readonly records: readonly ActivityRecord[];
  readonly settings: readonly SettingsSetting[];
}

export interface ServerLink {
  snapshot(): ServerSnapshot;
  subscribe(listener: (snapshot: ServerSnapshot) => void): () => void;
  /** The connection while there is one, for a call. */
  server(): Server | undefined;
  stop(): void;
}

const FIRST_RETRY_MS = 100;
const LAST_RETRY_MS = 5000;

export const OFFLINE: ServerSnapshot = {
  connected: false,
  version: undefined,
  build: undefined,
  rows: [],
  records: [],
  settings: [],
};

/**
 * Follows the server on `socketPath`, reconnecting until stopped: `chats.watch`, `activity.watch`
 * and `settings.watch`, each event replacing what it lists.
 */
export function followServer(socketPath: string): ServerLink {
  const stopped = new AbortController();
  const listeners = new Set<(snapshot: ServerSnapshot) => void>();
  let current = OFFLINE;
  let connection: Server | undefined;

  const set = (next: Partial<ServerSnapshot>): void => {
    current = { ...current, ...next };
    for (const listener of listeners) listener(current);
  };

  const follow = async <T>(
    events: AsyncIterable<T>,
    read: (event: T) => Partial<ServerSnapshot>,
  ): Promise<void> => {
    for await (const event of events) set(read(event));
  };

  void (async () => {
    let wait = FIRST_RETRY_MS;
    const { signal } = stopped;

    while (!signal.aborted) {
      const server = dial(socketPath);
      const watching = new AbortController();
      const options = { signal: AbortSignal.any([signal, watching.signal]) };

      try {
        const version = await server.call("server.version", {}, { signal });
        wait = FIRST_RETRY_MS;
        connection = server;
        set({ connected: true, version: version.version, build: version.build });

        await Promise.race([
          server.closed,
          follow(server.watch("chats.watch", {}, options), (event) => ({
            rows: [
              ...new Map(
                [...(event.pinned ?? []), ...event.chats].map((row) => [row.id, row]),
              ).values(),
            ],
          })),
          follow(server.watch("activity.watch", {}, options), (event) => ({
            records: event.records,
          })),
          follow(server.watch("settings.watch", {}, options), (event) => ({
            settings: event.settings,
          })),
        ]);
      } catch {
        if (signal.aborted) break;
      } finally {
        watching.abort();
        connection = undefined;
        server.close();
        if (current.connected) set(OFFLINE);
      }

      if (signal.aborted) break;
      await sleep(wait, undefined, { signal }).catch(() => undefined);
      wait = Math.min(wait * 2, LAST_RETRY_MS);
    }
  })();

  return {
    snapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    server: () => connection,
    stop: () => stopped.abort(),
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

/** What works on the server now: chats with a run going, and terminal commands still running. */
export async function readActivity(server: Server): Promise<ServerActivity> {
  const watching = new AbortController();
  const listed = server
    .watch("chats.watch", {}, { signal: watching.signal })
    [Symbol.asyncIterator]();

  try {
    const first = await listed.next();
    const rows = first.done === true ? [] : [...(first.value.pinned ?? []), ...first.value.chats];
    const { terminals } = await server.call("terminals.list", {});

    return {
      runs: new Set(rows.filter(runWorking).map((row) => row.id)).size,
      jobs: terminals.filter((terminal) => terminal.busy && terminal.exit === undefined).length,
    };
  } finally {
    watching.abort();
  }
}

/** `readActivity` over a connection of its own to the server on `socketPath`. */
export async function readActivityAt(socketPath: string): Promise<ServerActivity> {
  const server = dial(socketPath);

  try {
    return await readActivity(server);
  } finally {
    server.close();
  }
}
