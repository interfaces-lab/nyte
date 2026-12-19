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
  /**
   * Keeps `text`, a `T` the caller has already turned into JSON, the same way `write` does. Pass
   * `bytes` when the caller already knows the text's UTF-8 size. False when it is too big to keep.
   */
  writeSerialized(storage: KeptStorage, id: string, text: string, bytes?: number): boolean;
}

export interface KeptGroupOptions {
  /** Names the group's keys: `kept:<name>` for its index, `kept:<name>:<id>` for each entry. */
  readonly name: string;
  /** The entries' format, such as the API's schema hash. */
  readonly version: string;
  readonly limit: number;
  readonly maxBytes: number;
}

/**
 * The UTF-8 size of `text`, as MMKV stores it, counted without encoding it. A lone surrogate counts
 * as the 3 bytes of the replacement character that takes its place.
 */
export function utf8Bytes(text: string): number {
  let bytes = 0;
  const length = text.length;

  for (let i = 0; i < length; i += 1) {
    const code = text.charCodeAt(i);

    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x08_00) {
      bytes += 2;
    } else if (code >= 0xd8_00 && code <= 0xdb_ff) {
      if (i + 1 < length) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xdc_00 && next <= 0xdf_ff) {
          bytes += 4;
          i += 1;
          continue;
        }
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }

  return bytes;
}

function trustKept<T>(_witness: T | undefined, _value: unknown): asserts _value is T {}

export function keptGroup<T>({ name, version, limit, maxBytes }: KeptGroupOptions): KeptGroup<T> {
  const indexKey = `kept:${name}`;
  const prefix = `${indexKey}:`;
  const opened = new WeakSet<KeptStorage>();
  const lastWritten = new WeakMap<KeptStorage, Map<string, string>>();

  const writtenFor = (storage: KeptStorage): Map<string, string> => {
    let cache = lastWritten.get(storage);
    if (cache === undefined) {
      cache = new Map();
      lastWritten.set(storage, cache);
    }
    return cache;
  };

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
    lastWritten.delete(storage);

    for (const key of storage.getAllKeys()) {
      if (key === indexKey || key.startsWith(prefix)) storage.remove(key);
    }

    return [];
  };

  const remove = (storage: KeptStorage, ids: readonly string[], id: string) => {
    lastWritten.get(storage)?.delete(id);
    storage.remove(`${prefix}${id}`);
    if (ids.includes(id)) {
      writeIds(
        storage,
        ids.filter((one) => one !== id),
      );
    }
  };

  const writeText = (
    storage: KeptStorage,
    id: string,
    text: string,
    bytes = utf8Bytes(text),
  ): boolean => {
    const ids = open(storage);

    if (bytes > maxBytes) {
      remove(storage, ids, id);

      return false;
    }

    const cache = writtenFor(storage);
    const known = cache.get(id);
    if (known !== text) {
      if (known !== undefined || storage.getString(`${prefix}${id}`) !== text) {
        storage.set(`${prefix}${id}`, text);
      }
      cache.set(id, text);
    }

    if (ids[0] !== id) {
      const next = [id, ...ids.filter((one) => one !== id)];

      for (const dropped of next.slice(limit)) {
        cache.delete(dropped);
        storage.remove(`${prefix}${dropped}`);
      }
      writeIds(storage, next.slice(0, limit));
    }

    return true;
  };

  return {
    read(storage, id) {
      const ids = open(storage);
      const text = storage.getString(`${prefix}${id}`);

      if (text === undefined) {
        lastWritten.get(storage)?.delete(id);
        return undefined;
      }
      const value = ids.includes(id) ? parseJson(text) : undefined;

      if (value === undefined) {
        remove(storage, ids, id);

        return undefined;
      }

      writtenFor(storage).set(id, text);
      trustKept<T>(undefined, value);

      return value;
    },
    write(storage, id, value) {
      return writeText(storage, id, JSON.stringify(value));
    },
    writeSerialized(storage, id, text, bytes) {
      return writeText(storage, id, text, bytes);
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
