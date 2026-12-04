import type { Schema } from "@nyte-ai/schema";

/** The part of an MMKV instance the host store reads and writes. */
export interface KeyValue {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  remove(key: string): boolean;
  getAllKeys(): string[];
}

/** A value the host confirmed at `savedAt`, by this iPhone's clock. */
export interface Saved<T> {
  readonly savedAt: number;
  readonly value: T;
}

/** Reads a stored value's JSON, or returns undefined when it isn't a `T`. */
export type Decode<T> = (value: unknown) => T | undefined;

/** One key's saved value, read once per store and then served from memory until it is written. */
export interface SavedRecord<T> {
  read(storage: KeyValue): Saved<T> | undefined;
  write(storage: KeyValue, saved: Saved<T>): void;
}

const VERSION = 1;

export function encodeSaved<T>(saved: Saved<T>): string {
  return JSON.stringify({ v: VERSION, savedAt: saved.savedAt, value: saved.value });
}

/** `text` as a saved `T`, or undefined when it is missing, unreadable, from another version or not a `T`. */
export function decodeSaved<T>(text: string | undefined, decode: Decode<T>): Saved<T> | undefined {
  if (text === undefined) return undefined;
  const stored = parseJson(text);

  if (
    typeof stored !== "object" ||
    stored === null ||
    !("v" in stored) ||
    stored.v !== VERSION ||
    !("savedAt" in stored) ||
    typeof stored.savedAt !== "number" ||
    !("value" in stored)
  ) {
    return undefined;
  }

  const value = decode(stored.value);

  return value === undefined ? undefined : { savedAt: stored.savedAt, value };
}

export function savedRecord<T>(key: string, decode: Decode<T>): SavedRecord<T> {
  const read = new WeakMap<KeyValue, { readonly saved: Saved<T> | undefined }>();

  return {
    read(storage) {
      const known = read.get(storage);

      if (known !== undefined) return known.saved;
      const saved = decodeSaved(storage.getString(key), decode);
      read.set(storage, { saved });

      return saved;
    },
    write(storage, saved) {
      storage.set(key, encodeSaved(saved));
      read.set(storage, { saved });
    },
  };
}

/** `value` when `schema` accepts it. */
export function parsed<T>(schema: Schema<T>, value: unknown): T | undefined {
  const result = schema["~standard"].validate(value);

  return result instanceof Promise || result.issues !== undefined ? undefined : result.value;
}

/** The rows of `value` that `schema` accepts, or undefined when `value` isn't an array. */
export function parsedRows<T>(schema: Schema<T>, value: unknown): readonly T[] | undefined {
  if (!Array.isArray(value)) return undefined;

  return value.flatMap((row: unknown) => {
    const parsedRow = parsed(schema, row);

    return parsedRow === undefined ? [] : [parsedRow];
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
