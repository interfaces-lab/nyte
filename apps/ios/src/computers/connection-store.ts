import type { HostId } from "@nyte-ai/sdk";
import { parseStoredHosts, storedHosts } from "./connection.ts";
import type { HostAddress, SavedHost, SavedHosts } from "./connection.ts";

export interface SavedHostStorage {
  readonly read: () => Promise<string | null>;
  readonly write: (text: string) => Promise<void>;
  readonly remove: () => Promise<void>;
}

export type SavedHostSnapshot =
  | { readonly kind: "loading" }
  | { readonly kind: "none" }
  | { readonly kind: "unknown" }
  | { readonly kind: "saved"; readonly active: SavedHost; readonly hosts: readonly SavedHost[] };

/** A host the host itself has confirmed, ready to save. */
export interface PairedHost extends HostAddress {
  readonly hostId: HostId;
}

export type SaveResult =
  | {
      readonly kind: "saved";
      readonly host: SavedHost;
      /** The saved hosts `host` pushed out of the list, whose data goes with them. */
      readonly displaced: readonly SavedHost[];
    }
  | { readonly kind: "cancelled" }
  | { readonly kind: "failed" };

export interface SavedHostStore {
  readonly getSnapshot: () => SavedHostSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  readonly load: () => Promise<void>;
  /**
   * Saves `next` as the active host, in the place of `replacing` or of a host at the same address.
   * It keeps that host's `id` when the same host answered, so its saved data stays.
   */
  readonly save: (
    next: PairedHost,
    signal: AbortSignal,
    replacing?: SavedHost,
  ) => Promise<SaveResult>;
  readonly select: (host: SavedHost) => Promise<void>;
  readonly remove: (host: SavedHost) => Promise<void>;
}

export function createSavedHostStore(storage: SavedHostStorage): SavedHostStore {
  let snapshot: SavedHostSnapshot = { kind: "loading" };
  let queue: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();

  const publish = (next: SavedHostSnapshot) => {
    snapshot = next;

    for (const listener of listeners) listener();
  };

  const publishHosts = (next: SavedHosts | undefined) =>
    publish(
      next === undefined
        ? { kind: "none" }
        : { kind: "saved", active: next.active, hosts: next.hosts },
    );

  const current = (): SavedHosts | undefined =>
    snapshot.kind === "saved" ? { hosts: snapshot.hosts, active: snapshot.active } : undefined;

  const persist = (next: SavedHosts | undefined) =>
    next === undefined ? storage.remove() : storage.write(storedHosts(next));

  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);

    return run;
  };

  const readStored = async () => {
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
    load: () => exclusive(readStored),
    save: (next, signal, replacing) =>
      exclusive(async () => {
        await readStored();

        if (signal.aborted) return { kind: "cancelled" };
        const previous = current();
        const hosts = previous?.hosts ?? [];
        const slot = hosts.findIndex((host) => host.url === next.url || host.id === replacing?.id);
        const replaced = hosts[slot];
        const kept = hosts.filter((host, index) => index !== slot && host.url !== next.url);
        const sameHost = replaced !== undefined && replaced.hostId === next.hostId;
        const saved: SavedHost = { ...next, id: sameHost ? replaced.id : crypto.randomUUID() };
        const at = slot === -1 ? kept.length : slot;
        const nextHosts: SavedHosts = {
          hosts: [...kept.slice(0, at), saved, ...kept.slice(at)],
          active: saved,
        };

        try {
          await persist(nextHosts);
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

        publishHosts(nextHosts);

        const displaced = hosts.filter(
          (host) => !nextHosts.hosts.some((candidate) => candidate.id === host.id),
        );

        return { kind: "saved", host: saved, displaced };
      }),
    select: (host) =>
      exclusive(async () => {
        await readStored();
        const saved = current();

        if (saved === undefined || saved.active.id === host.id) return;
        const active = saved.hosts.find((candidate) => candidate.id === host.id);

        if (active === undefined) return;
        const next = { hosts: saved.hosts, active };
        await persist(next);
        publishHosts(next);
      }),
    remove: (removed) =>
      exclusive(async () => {
        await readStored();
        const saved = current();

        if (saved === undefined || !saved.hosts.some((host) => host.id === removed.id)) return;
        const hosts = saved.hosts.filter((host) => host.id !== removed.id);
        const active = saved.active.id === removed.id ? hosts[0] : saved.active;
        const next = active === undefined ? undefined : { hosts, active };
        await persist(next);
        publishHosts(next);
      }),
  };
}
