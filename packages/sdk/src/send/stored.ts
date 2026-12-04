import {
  idSchema,
  isJsonObject,
  JournalEntrySchema,
  OPERATIONS,
  readJson,
  standard,
} from "@nyte-ai/schema";
import type { HostId, JournalEntry, OperationInput } from "@nyte-ai/schema";
import { Type } from "typebox";
import { parsed } from "../connection/receipts.ts";

/**
 * Where a connection's journal keeps the messages and chat starts its host has not answered, so
 * they outlive the process. It holds one serialised entry per key and is read and written
 * synchronously, so a key-value store such as MMKV can back it. A client replays only its own
 * host's entries, so several hosts can share one storage. The journal deletes any key whose text
 * it can't read, including text another version wrote.
 */
export interface JournalStorage {
  keys(): readonly string[];
  get(key: string): string | undefined;
  set(key: string, text: string): void;
  delete(key: string): void;
}

export type StartInput = OperationInput<"sessions.start">;

export interface StartEntry {
  readonly host: HostId;
  readonly at: number;
  readonly input: StartInput;
}

export type Journaled =
  | { readonly kind: "send"; readonly entry: JournalEntry }
  | { readonly kind: "start"; readonly entry: StartEntry };

export interface StoredJournal {
  /** `host`'s entries, oldest first. Deletes every key whose text is not an entry. */
  load(host: HostId): readonly Journaled[];
  put(journaled: Journaled): void;
  remove(host: HostId, id: string): void;
}

const VERSION = 1;

const StartHeaderSchema = standard(Type.Object({ host: idSchema<"host">(), at: Type.Number() }));

export function storedJournal(storage: JournalStorage): StoredJournal {
  return {
    load(host) {
      return storage
        .keys()
        .flatMap((key) => {
          const text = storage.get(key);
          const journaled = text === undefined ? null : readJournaled(text);

          if (journaled === null) {
            storage.delete(key);

            return [];
          }

          return journaled.entry.host === host ? [journaled] : [];
        })
        .toSorted((left, right) => left.entry.at - right.entry.at);
    },
    put(journaled) {
      const id = journaled.kind === "send" ? journaled.entry.id : journaled.entry.input.id;
      storage.set(
        journalKey(journaled.entry.host, id),
        JSON.stringify({ v: VERSION, ...journaled }),
      );
    },
    remove(host, id) {
      storage.delete(journalKey(host, id));
    },
  };
}

export function memoryJournal(): JournalStorage {
  const texts = new Map<string, string>();

  return {
    keys: () => [...texts.keys()],
    get: (key) => texts.get(key),
    set(key, text) {
      texts.set(key, text);
    },
    delete(key) {
      texts.delete(key);
    },
  };
}

function journalKey(host: HostId, id: string): string {
  return JSON.stringify([host, id]);
}

function readJournaled(text: string): Journaled | null {
  const stored = readJson(text);

  if (!isJsonObject(stored) || stored.v !== VERSION || !isJsonObject(stored.entry)) return null;

  if (stored.kind === "send") {
    const entry = parsed(JournalEntrySchema, stored.entry);

    return entry === null ? null : { kind: "send", entry };
  }

  if (stored.kind !== "start") return null;
  const header = parsed(StartHeaderSchema, stored.entry);
  const input = parsed(OPERATIONS["sessions.start"].input, stored.entry.input);

  return header === null || input === null
    ? null
    : { kind: "start", entry: { host: header.host, at: header.at, input } };
}
