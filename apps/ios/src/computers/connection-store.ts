import { followServer } from "@nyte-ai/sdk/connect";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { parseJson } from "../store/saved.ts";
import type { SavedHost } from "./connection.ts";

/** Where the saved hosts live as text, such as a Keychain item. */
export interface SavedHostStorage {
  readonly read: () => Promise<string | null>;
  readonly write: (text: string) => Promise<void>;
  readonly remove: () => Promise<void>;
}

/** The saved hosts: still loading, unavailable, none, unreadable (such as hosts an older build saved), or saved with one active. */
export type SavedHosts =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "none" }
  | { readonly kind: "unreadable" }
  | { readonly kind: "saved"; readonly active: SavedHost; readonly hosts: readonly SavedHost[] };

export interface SavedHostStore {
  readonly getSnapshot: () => SavedHosts;
  readonly subscribe: (listener: () => void) => () => void;
  readonly load: () => Promise<void>;
  /** Saves `host` as the active host, in the place of a saved one with its id. Rejects when the storage does. */
  readonly save: (host: SavedHost) => Promise<void>;
  readonly select: (id: string) => Promise<void>;
  /**
   * Keeps the saved host `id` under the name and the address its server now says it has. The
   * active host stays the active one.
   */
  readonly follow: (id: string, said: Parameters<typeof followServer>[1]) => Promise<void>;
  readonly remove: (id: string) => Promise<void>;
}

const FORMAT = 3;

type Saved = Extract<SavedHosts, { readonly kind: "saved" }>;

export function createSavedHostStore(storage: SavedHostStorage): SavedHostStore {
  let snapshot: SavedHosts = { kind: "loading" };
  let queue: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();

  const publish = (next: SavedHosts): void => {
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const update = (change?: (saved: Saved | undefined) => Saved | undefined | "same") => {
    const run = queue.then(async () => {
      if (snapshot.kind === "loading" || snapshot.kind === "unavailable") {
        let text: string | null;
        try {
          text = (await storage.read()) ?? (await storage.read());
        } catch (cause) {
          publish({ kind: "unavailable" });
          if (change) throw cause;
          return;
        }
        publish(text === null ? { kind: "none" } : parseStoredHosts(text));
      }
      if (!change) return;
      const next = change(snapshot.kind === "saved" ? snapshot : undefined);
      if (next === "same") return;
      await (next === undefined ? storage.remove() : storage.write(storedHosts(next)));
      publish(next ?? { kind: "none" });
    });
    queue = run.catch(() => undefined);

    return run;
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load: () => update(),
    save: (host) =>
      update((saved) => {
        const hosts = saved?.hosts ?? [];
        const next = hosts.some((one) => one.id === host.id)
          ? hosts.map((one) => (one.id === host.id ? host : one))
          : [...hosts, host];
        return { kind: "saved", hosts: next, active: host };
      }),
    select: (id) =>
      update((saved) => {
        const active = saved?.hosts.find((one) => one.id === id);
        return saved === undefined || active === undefined || saved.active.id === id
          ? "same"
          : { ...saved, active };
      }),
    follow: (id, said) =>
      update((saved) => {
        const before = saved?.hosts.find((one) => one.id === id);
        const host = before && followServer(before, said);
        if (saved === undefined || host === undefined || host === before) return "same";
        return {
          kind: "saved",
          hosts: saved.hosts.map((one) => (one.id === id ? host : one)),
          active: saved.active.id === id ? host : saved.active,
        };
      }),
    remove: (id) =>
      update((saved) => {
        if (saved === undefined || !saved.hosts.some((one) => one.id === id)) return "same";
        const hosts = saved.hosts.filter((one) => one.id !== id);
        const active = saved.active.id === id ? hosts[0] : saved.active;
        return active === undefined ? undefined : { kind: "saved", hosts, active };
      }),
  };
}

const StoredHostsSchema = Type.Object({
  v: Type.Literal(FORMAT),
  hosts: Type.Array(
    Type.Object({ id: Type.String(), name: Type.String(), address: Type.String() }),
  ),
  active: Type.String(),
});

/** The saved hosts the text holds, or `unreadable` for anything else, including an older build's format. */
export function parseStoredHosts(text: string): SavedHosts {
  const value = parseJson(text);

  if (!Value.Check(StoredHostsSchema, value)) return { kind: "unreadable" };
  const hosts = value.hosts.map(({ id, name, address }) => ({ id, name, address }));
  const active = hosts.find((host) => host.id === value.active);

  return active === undefined ? { kind: "unreadable" } : { kind: "saved", hosts, active };
}

function storedHosts(saved: Saved): string {
  return JSON.stringify({ v: FORMAT, hosts: saved.hosts, active: saved.active.id });
}
