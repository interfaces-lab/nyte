import { Type } from "typebox";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import type { OutboxStore, Saved as Unsent } from "@nyte-ai/sdk/connect";

/** The part of an MMKV instance the host store reads and writes. */
export interface KeyValue {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  remove(key: string): boolean;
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

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Reads a stored JSON list of `schema`, or none when the text is missing or unreadable. The
 * composer asks again on every keystroke, so the last text read is kept.
 */
export function listParser<T extends TSchema>(
  schema: T,
): (text: string | undefined) => readonly Static<T>[] {
  const list = Type.Array(schema);
  let last: { readonly text: string; readonly items: readonly Static<T>[] } | undefined;

  return (text) => {
    if (text === undefined) return [];

    if (last?.text !== text) {
      const value = parseJson(text);
      last = { text, items: Value.Check(list, value) ? value : [] };
    }

    return last.items;
  };
}

const OUTBOX_KEY = "outbox";

/**
 * An {@link OutboxStore} on one key: the messages as a list, oldest first. A saved message keeps
 * its place when it is saved again, such as after one of its uploads lands.
 */
export function outboxStore(records: KeyValue): OutboxStore {
  let saved: readonly Unsent[] | undefined;

  const load = (): readonly Unsent[] => (saved ??= readOutbox(records.getString(OUTBOX_KEY)));
  const write = (next: readonly Unsent[]): void => {
    saved = next;
    if (next.length === 0) records.remove(OUTBOX_KEY);
    else records.set(OUTBOX_KEY, JSON.stringify(next));
  };

  return {
    load,
    save(message) {
      const now = load();
      write(
        now.some((one) => one.id === message.id)
          ? now.map((one) => (one.id === message.id ? message : one))
          : [...now, message],
      );
    },
    remove(id) {
      const now = load();
      if (now.some((one) => one.id === id)) write(now.filter((one) => one.id !== id));
    },
  };
}

function readOutbox(text: string | undefined): readonly Unsent[] {
  const value = text === undefined ? [] : parseJson(text);

  return Array.isArray(value)
    ? value.filter(
        (one: unknown): one is Unsent =>
          typeof one === "object" &&
          one !== null &&
          "id" in one &&
          typeof one.id === "string" &&
          "chat" in one &&
          typeof one.chat === "string" &&
          "text" in one &&
          typeof one.text === "string" &&
          (!("files" in one) || Array.isArray(one.files)) &&
          "kind" in one &&
          (one.kind === "send" ||
            (one.kind === "edit" && "entry" in one && typeof one.entry === "string")),
      )
    : [];
}
