import { parseJson } from "./saved.ts";
import type { Decode, KeyValue, Saved } from "./saved.ts";

/** A host store's records with the keys they hold, so a new format can drop every kept entry. */
export interface KeptStorage extends KeyValue {
  getAllKeys(): string[];
}

/**
 * Server snapshots this iPhone draws while the server is still out of reach, one entry per id,
 * the `limit` most recently written. An entry whose JSON is over `maxBytes` isn't kept. Entries
 * written under another `version`, or that no longer decode, are deleted when they are read.
 */
export interface KeptGroup<T> {
  read(storage: KeptStorage, id: string): Saved<T> | undefined;
  /** Keeps `saved` as the most recent entry, dropping the oldest past the limit. False when it is too big to keep. */
  write(storage: KeptStorage, id: string, saved: Saved<T>): boolean;
  remove(storage: KeptStorage, id: string): void;
  /** The ids kept, most recent first. */
  ids(storage: KeptStorage): readonly string[];
}

export interface KeptGroupOptions<T> {
  /** Names the group's keys: `kept:<name>` for its index, `kept:<name>:<id>` for each entry. */
  readonly name: string;
  /** The entries' format. Any other drops the whole group on first use. */
  readonly version: string;
  readonly limit: number;
  readonly maxBytes: number;
  readonly decode: Decode<T>;
}

const encoder = new TextEncoder();

/** The UTF-8 size of `text`, as MMKV stores it. */
export function utf8Bytes(text: string): number {
  return encoder.encode(text).byteLength;
}

export function keptGroup<T>({
  name,
  version,
  limit,
  maxBytes,
  decode,
}: KeptGroupOptions<T>): KeptGroup<T> {
  const indexKey = `kept:${name}`;
  const prefix = `${indexKey}:`;
  const entryKey = (id: string) => `${prefix}${id}`;
  const opened = new WeakSet<KeptStorage>();

  const readIds = (storage: KeptStorage): readonly string[] | undefined => {
    const text = storage.getString(indexKey);
    const index = text === undefined ? undefined : parseJson(text);

    if (
      typeof index !== "object" ||
      index === null ||
      !("v" in index) ||
      index.v !== version ||
      !("ids" in index) ||
      !Array.isArray(index.ids)
    ) {
      return undefined;
    }

    return index.ids.filter((id: unknown): id is string => typeof id === "string");
  };

  const writeIds = (storage: KeptStorage, ids: readonly string[]) => {
    if (ids.length === 0) storage.remove(indexKey);
    else storage.set(indexKey, JSON.stringify({ v: version, ids }));
  };

  const open = (storage: KeptStorage): readonly string[] => {
    const ids = readIds(storage);

    if (opened.has(storage)) return ids ?? [];
    opened.add(storage);

    if (ids !== undefined) return ids;

    for (const key of storage.getAllKeys()) {
      if (key === indexKey || key.startsWith(prefix)) storage.remove(key);
    }

    return [];
  };

  const remove = (storage: KeptStorage, id: string) => {
    const ids = open(storage);
    storage.remove(entryKey(id));
    if (!ids.includes(id)) return;
    writeIds(
      storage,
      ids.filter((one) => one !== id),
    );
  };

  const touch = (storage: KeptStorage, ids: readonly string[], id: string) => {
    if (ids[0] === id) return;
    const next = [id, ...ids.filter((one) => one !== id)];

    for (const dropped of next.slice(limit)) storage.remove(entryKey(dropped));
    writeIds(storage, next.slice(0, limit));
  };

  return {
    read(storage, id) {
      const ids = open(storage);
      const text = storage.getString(entryKey(id));

      if (text === undefined) return undefined;
      const saved = decodeEntry(text, version, decode);

      if (saved === undefined || !ids.includes(id)) remove(storage, id);

      return saved !== undefined && ids.includes(id) ? saved : undefined;
    },
    write(storage, id, saved) {
      const ids = open(storage);
      const text = JSON.stringify({ v: version, savedAt: saved.savedAt, value: saved.value });

      if (utf8Bytes(text) > maxBytes) {
        remove(storage, id);

        return false;
      }

      if (storage.getString(entryKey(id)) !== text) storage.set(entryKey(id), text);
      touch(storage, ids, id);

      return true;
    },
    remove,
    ids: open,
  };
}

function decodeEntry<T>(text: string, version: string, decode: Decode<T>): Saved<T> | undefined {
  const stored = parseJson(text);

  if (
    typeof stored !== "object" ||
    stored === null ||
    !("v" in stored) ||
    stored.v !== version ||
    !("savedAt" in stored) ||
    typeof stored.savedAt !== "number" ||
    !("value" in stored)
  ) {
    return undefined;
  }

  const value = decode(stored.value);

  return value === undefined ? undefined : { savedAt: stored.savedAt, value };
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
