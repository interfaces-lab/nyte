import { parseJson } from "./saved.ts";
import type { KeyValue } from "./saved.ts";

export interface KeptStorage extends KeyValue {
  getAllKeys(): string[];
}

export interface KeptGroup<T> {
  has(storage: KeptStorage, id: string): boolean;
  read(storage: KeptStorage, id: string): T | undefined;
  write(storage: KeptStorage, id: string, value: T): boolean;
  writeSerialized(storage: KeptStorage, id: string, text: string, bytes?: number): boolean;
}

export interface KeptGroupOptions {
  readonly name: string;
  readonly version: string;
  readonly limit: number;
  readonly maxBytes: number;
}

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
  const opened = new WeakMap<
    KeptStorage,
    { ids: readonly string[]; readonly written: Map<string, string> }
  >();

  const open = (storage: KeptStorage) => {
    let group = opened.get(storage);
    if (group === undefined) {
      group = { ids: readIndex(storage), written: new Map() };
      opened.set(storage, group);
    }
    return group;
  };

  const readIndex = (storage: KeptStorage): readonly string[] => {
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
      return index.ids;
    }

    for (const key of storage.getAllKeys()) {
      if (key === indexKey || key.startsWith(prefix)) storage.remove(key);
    }

    return [];
  };

  const setIds = (storage: KeptStorage, ids: readonly string[]) => {
    open(storage).ids = ids;
    if (ids.length === 0) storage.remove(indexKey);
    else storage.set(indexKey, JSON.stringify({ v: version, ids }));
  };

  const remove = (storage: KeptStorage, id: string) => {
    const { ids, written } = open(storage);
    if (ids.includes(id)) {
      setIds(
        storage,
        ids.filter((one) => one !== id),
      );
    }
    written.delete(id);
    storage.remove(`${prefix}${id}`);
  };

  const writeSerialized = (
    storage: KeptStorage,
    id: string,
    text: string,
    bytes = utf8Bytes(text),
  ): boolean => {
    if (bytes > maxBytes) {
      remove(storage, id);

      return false;
    }

    const { ids, written } = open(storage);
    if (written.get(id) !== text) {
      storage.set(`${prefix}${id}`, text);
      written.set(id, text);
    }

    if (ids[0] !== id) {
      const next = [id, ...ids.filter((one) => one !== id)];
      setIds(storage, next.slice(0, limit));
      for (const dropped of next.slice(limit)) {
        written.delete(dropped);
        storage.remove(`${prefix}${dropped}`);
      }
    }

    return true;
  };

  return {
    has: (storage, id) =>
      open(storage).ids.includes(id) && storage.getString(`${prefix}${id}`) !== undefined,
    read(storage, id) {
      const { ids, written } = open(storage);
      const text = ids.includes(id) ? storage.getString(`${prefix}${id}`) : undefined;
      const value = text === undefined ? undefined : parseJson(text);

      if (text === undefined || value === undefined) {
        remove(storage, id);

        return undefined;
      }

      written.set(id, text);
      trustKept<T>(undefined, value);

      return value;
    },
    write: (storage, id, value) => writeSerialized(storage, id, JSON.stringify(value)),
    writeSerialized,
  };
}

export interface Debounced {
  schedule(write: () => void): void;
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
