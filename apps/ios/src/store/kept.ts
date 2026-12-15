import { parseJson } from "./saved.ts";
import type { KeyValue } from "./saved.ts";

/** A host store's records with the keys they hold, so a new format can drop every kept entry. */
export interface KeptStorage extends KeyValue {
  getAllKeys(): string[];
}

/**
 * Server snapshots this iPhone draws while the server is still out of reach, one entry per id,
 * the `limit` most recently written. An entry whose JSON is over `maxBytes` isn't kept. A group
 * last written under another `version` is dropped whole on first use, so an entry read back has
 * the shape it was written with.
 */
export interface KeptGroup<T> {
  read(storage: KeptStorage, id: string): T | undefined;
  /** Keeps `value` as the most recent entry, dropping the oldest past the limit. False when it is too big to keep. */
  write(storage: KeptStorage, id: string, value: T): boolean;
}

export interface KeptGroupOptions {
  /** Names the group's keys: `kept:<name>` for its index, `kept:<name>:<id>` for each entry. */
  readonly name: string;
  /** The entries' format, such as the API's schema hash. */
  readonly version: string;
  readonly limit: number;
  readonly maxBytes: number;
}

const encoder = new TextEncoder();

/** The UTF-8 size of `text`, as MMKV stores it. */
export function utf8Bytes(text: string): number {
  return encoder.encode(text).byteLength;
}

function trustKept<T>(_witness: T | undefined, _value: unknown): asserts _value is T {}

export function keptGroup<T>({ name, version, limit, maxBytes }: KeptGroupOptions): KeptGroup<T> {
  const indexKey = `kept:${name}`;
  const prefix = `${indexKey}:`;
  const opened = new WeakSet<KeptStorage>();

  const writeIds = (storage: KeptStorage, ids: readonly string[]) => {
    if (ids.length === 0) storage.remove(indexKey);
    else storage.set(indexKey, JSON.stringify({ v: version, ids }));
  };

  const open = (storage: KeptStorage): readonly string[] => {
    const text = storage.getString(indexKey);
    const index = text === undefined ? undefined : parseJson(text);
    if (
      typeof index === "object" &&
      index !== null &&
      "v" in index &&
      index.v === version &&
      "ids" in index &&
      Array.isArray(index.ids)
    ) {
      return index.ids.filter((id: unknown): id is string => typeof id === "string");
    }
    if (opened.has(storage)) return [];
    opened.add(storage);

    for (const key of storage.getAllKeys()) {
      if (key === indexKey || key.startsWith(prefix)) storage.remove(key);
    }

    return [];
  };

  const remove = (storage: KeptStorage, ids: readonly string[], id: string) => {
    storage.remove(`${prefix}${id}`);
    if (ids.includes(id)) {
      writeIds(
        storage,
        ids.filter((one) => one !== id),
      );
    }
  };

  return {
    read(storage, id) {
      const ids = open(storage);
      const text = storage.getString(`${prefix}${id}`);

      if (text === undefined) return undefined;
      const value = ids.includes(id) ? parseJson(text) : undefined;

      if (value === undefined) {
        remove(storage, ids, id);

        return undefined;
      }

      trustKept<T>(undefined, value);

      return value;
    },
    write(storage, id, value) {
      const ids = open(storage);
      const text = JSON.stringify(value);

      if (utf8Bytes(text) > maxBytes) {
        remove(storage, ids, id);

        return false;
      }

      if (storage.getString(`${prefix}${id}`) !== text) storage.set(`${prefix}${id}`, text);
      if (ids[0] !== id) {
        const next = [id, ...ids.filter((one) => one !== id)];

        for (const dropped of next.slice(limit)) storage.remove(`${prefix}${dropped}`);
        writeIds(storage, next.slice(0, limit));
      }

      return true;
    },
  };
}

/**
 * Runs the latest scheduled write once `wait` passes without another, or once `maxWait` has
 * passed since the first one still pending, so a stream of changes writes at most that often.
 */
export interface Debounced {
  schedule(write: () => void): void;
  /** Runs the pending write now, if there is one. */
  flush(): void;
  cancel(): void;
}

export function debounced({ wait, maxWait }: { wait: number; maxWait: number }): Debounced {
  let pending: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let since = 0;

  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
    pending = undefined;
  };

  const flush = () => {
    const write = pending;
    cancel();
    write?.();
  };

  return {
    schedule(write) {
      if (pending === undefined) since = Date.now();
      pending = write;
      clearTimeout(timer);
      timer = setTimeout(flush, Math.max(0, Math.min(wait, since + maxWait - Date.now())));
    },
    flush,
    cancel,
  };
}
