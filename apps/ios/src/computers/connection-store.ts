import { parseJson } from "../store/saved.ts";
import type { SavedHost } from "./connection.ts";

/** Where the saved hosts live as text, such as a Keychain item. */
export interface SavedHostStorage {
  readonly read: () => Promise<string | null>;
  readonly write: (text: string) => Promise<void>;
  readonly remove: () => Promise<void>;
}

/** The saved hosts: still loading, none, unreadable (such as hosts an older build saved), or saved with one active. */
export type SavedHosts =
  | { readonly kind: "loading" }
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
  readonly rename: (id: string, name: string) => Promise<void>;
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

  const readStored = async (): Promise<void> => {
    if (snapshot.kind !== "loading") return;
    try {
      const text = await storage.read();
      publish(text === null ? { kind: "none" } : parseStoredHosts(text));
    } catch {
      publish({ kind: "unreadable" });
    }
  };

  const update = (change: (saved: Saved | undefined) => Saved | undefined | "same") => {
    const run = queue.then(async () => {
      await readStored();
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
    load: () => update(() => "same"),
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
    rename: (id, name) =>
      update((saved) => {
        const renamed = saved?.hosts.find((one) => one.id === id);
        if (saved === undefined || renamed === undefined || renamed.name === name) return "same";
        const next = { ...renamed, name };
        return {
          kind: "saved",
          hosts: saved.hosts.map((one) => (one.id === id ? next : one)),
          active: saved.active.id === id ? next : saved.active,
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

/** The saved hosts the text holds, or `unreadable` for anything else, including an older build's format. */
export function parseStoredHosts(text: string): SavedHosts {
  const value = parseJson(text);

  if (
    typeof value !== "object" ||
    value === null ||
    !("v" in value) ||
    value.v !== FORMAT ||
    !("hosts" in value) ||
    !Array.isArray(value.hosts) ||
    !("active" in value)
  ) {
    return { kind: "unreadable" };
  }

  const hosts = value.hosts.flatMap((host: unknown) => {
    const read = readHost(host);
    return read === undefined ? [] : [read];
  });
  const active = hosts.find((host) => host.id === value.active);

  return active === undefined ? { kind: "unreadable" } : { kind: "saved", hosts, active };
}

function storedHosts(saved: Saved): string {
  return JSON.stringify({ v: FORMAT, hosts: saved.hosts, active: saved.active.id });
}

function readHost(value: unknown): SavedHost | undefined {
  if (
    typeof value !== "object" ||
    value === null ||
    !("id" in value) ||
    typeof value.id !== "string" ||
    !("name" in value) ||
    typeof value.name !== "string" ||
    !("address" in value) ||
    typeof value.address !== "string"
  ) {
    return undefined;
  }

  return { id: value.id, name: value.name, address: value.address };
}
