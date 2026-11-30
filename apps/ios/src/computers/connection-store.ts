import { parseStoredHosts, storedHosts } from "./connection.ts";
import type { Connection, SavedHosts } from "./connection.ts";

export interface ConnectionStorage {
  readonly read: () => Promise<string | null>;
  readonly write: (text: string) => Promise<void>;
  readonly remove: () => Promise<void>;
}

type ConnectionSnapshot =
  | { readonly kind: "loading" }
  | { readonly kind: "none" }
  | { readonly kind: "unknown" }
  | { readonly kind: "saved"; readonly saved: Connection; readonly hosts: readonly Connection[] };

type SaveResult =
  | { readonly kind: "saved" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "failed" };

export interface ConnectionStore {
  readonly getSnapshot: () => ConnectionSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  readonly load: () => Promise<void>;
  /** Saves `next` as the active host. It takes the place of `replacing` or of a host at the same address. */
  readonly save: (
    next: Connection,
    signal: AbortSignal,
    replacing?: Connection,
  ) => Promise<SaveResult>;
  readonly select: (host: Connection) => Promise<void>;
  readonly remove: (saved: Connection) => Promise<void>;
}

export function createConnectionStore(storage: ConnectionStorage): ConnectionStore {
  let snapshot: ConnectionSnapshot = { kind: "loading" };
  let queue: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();

  const publish = (next: ConnectionSnapshot) => {
    snapshot = next;

    for (const listener of listeners) listener();
  };

  const publishHosts = (next: SavedHosts | undefined) =>
    publish(
      next === undefined
        ? { kind: "none" }
        : { kind: "saved", saved: next.active, hosts: next.hosts },
    );

  const current = (): SavedHosts | undefined =>
    snapshot.kind === "saved" ? { hosts: snapshot.hosts, active: snapshot.saved } : undefined;

  const persist = (next: SavedHosts | undefined) =>
    next === undefined ? storage.remove() : storage.write(storedHosts(next));

  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);

    return run;
  };

  const settle = async () => {
    if (snapshot.kind !== "loading") return;

    try {
      const text = await storage.read();
      publishHosts(text === null ? undefined : parseStoredHosts(text));
    } catch {
      publish({ kind: "unknown" });
    }
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    load: () => exclusive(settle),
    save: (next, signal, replacing) =>
      exclusive(async () => {
        await settle();

        if (signal.aborted) return { kind: "cancelled" };
        const previous = current();
        const hosts = previous?.hosts ?? [];

        const slot = hosts.findIndex(
          (host) => host.url === next.url || host.url === replacing?.url,
        );

        const kept = hosts.filter(
          (host, index) => index !== slot && host.url !== next.url && host.url !== replacing?.url,
        );

        const at = slot === -1 ? kept.length : slot;
        const saved: SavedHosts = {
          hosts: [...kept.slice(0, at), next, ...kept.slice(at)],
          active: next,
        };

        try {
          await persist(saved);
        } catch {
          return { kind: "failed" };
        }

        if (signal.aborted) {
          try {
            await persist(previous);

            return { kind: "cancelled" };
          } catch {
            await storage.remove().catch(() => undefined);
            publish({ kind: "unknown" });

            return { kind: "failed" };
          }
        }

        publishHosts(saved);

        return { kind: "saved" };
      }),
    select: (host) =>
      exclusive(async () => {
        await settle();
        const saved = current();

        if (saved === undefined || saved.active === host || !saved.hosts.includes(host)) return;
        const next = { hosts: saved.hosts, active: host };
        await persist(next);
        publishHosts(next);
      }),
    remove: (removed) =>
      exclusive(async () => {
        await settle();
        const saved = current();

        if (saved === undefined || !saved.hosts.includes(removed)) return;
        const hosts = saved.hosts.filter((host) => host !== removed);
        const active = saved.active === removed ? hosts[0] : saved.active;
        const next = active === undefined ? undefined : { hosts, active };
        await persist(next);
        publishHosts(next);
      }),
  };
}
