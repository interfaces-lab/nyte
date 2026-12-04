import { createMMKV, deleteMMKV, existsMMKV } from "react-native-mmkv";
import type { MMKV } from "react-native-mmkv";
import type { JournalStorage } from "@nyte-ai/sdk/client";
import type { KeyValue } from "./saved.ts";

/**
 * What this iPhone keeps for one saved host, in two encrypted MMKV instances named by the host's
 * local id. `data` holds the saved Inbox, folders, models and chats, and the drafts, defaults and
 * folder choice. `journal` is the SDK's send journal of unsent messages, which deletes any key it can't
 * read and so has an instance of its own.
 */
export interface HostStore {
  readonly id: string;
  /** The host's records. Writes stop once the host is forgotten. */
  readonly records: KeyValue;
  /** The same instance, for the MMKV hooks that follow one key. */
  readonly data: MMKV;
  readonly journal: JournalStorage;
}

const LEGACY_INSTANCES = ["nyte.inbox", "nyte.drafts", "nyte.workspaces", "nyte.agent-defaults"];

const forgotten = new Set<string>();

export function openHostStore(id: string, encryptionKey: string): HostStore {
  const data = openInstance(`nyte.host.${id}`, encryptionKey);
  const journal = openInstance(`nyte.journal.${id}`, encryptionKey);

  return {
    id,
    data,
    records: {
      getString: (key) => data.getString(key),
      set(key, value) {
        if (!forgotten.has(id)) data.set(key, value);
      },
      remove: (key) => data.remove(key),
      getAllKeys: () => data.getAllKeys(),
    },
    journal: {
      keys: () => journal.getAllKeys(),
      get: (key) => journal.getString(key),
      set(key, text) {
        if (!forgotten.has(id)) journal.set(key, text);
      },
      delete(key) {
        journal.remove(key);
      },
    },
  };
}

/**
 * Wipes everything this iPhone kept for the host: its saved data, drafts, defaults, folder choice
 * and unsent messages. Writes that arrive later, such as a closing screen's save, are dropped. The
 * emptied files stay, because deleting an instance that is open would leave its handle dangling.
 */
export function wipeHostStore(id: string, encryptionKey: string): void {
  forgotten.add(id);

  for (const instance of [`nyte.host.${id}`, `nyte.journal.${id}`]) {
    const opened = openInstance(instance, encryptionKey);
    opened.clearAll();
    opened.trim();
  }
}

/** Deletes the plain-text instances older builds wrote. Nothing in this build opens them. */
export function deleteLegacyStores(): void {
  for (const instance of LEGACY_INSTANCES) {
    if (existsMMKV(instance)) deleteMMKV(instance);
  }
}

function openInstance(instance: string, encryptionKey: string): MMKV {
  return createMMKV({ id: instance, encryptionKey, encryptionType: "AES-256" });
}
