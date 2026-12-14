import { createMMKV, deleteMMKV, existsMMKV } from "react-native-mmkv";
import type { MMKV } from "react-native-mmkv";
import type { OutboxStore } from "@nyte-ai/sdk/connect";
import type { KeptStorage } from "./kept.ts";
import { outboxStore } from "./saved.ts";
import type { KeyValue } from "./saved.ts";

/**
 * What this iPhone keeps for one paired server, in one encrypted MMKV instance named by the
 * server's id: the snapshots it draws while away, drafts and choices, and the outbox of messages
 * still to send.
 */
export interface HostStore {
  readonly id: string;
  /** The server's records. Writes stop once the server is forgotten. */
  readonly records: KeyValue;
  /** The same instance, for the MMKV hooks that follow one key. */
  readonly data: MMKV;
  /** Where the connection keeps its outbox across restarts. */
  readonly outbox: OutboxStore;
  /** The records with their keys listed, for the server snapshots kept to draw before the server answers. */
  readonly kept: KeptStorage;
}

const LEGACY_INSTANCES = ["nyte.inbox", "nyte.drafts", "nyte.workspaces", "nyte.agent-defaults"];

const forgotten = new Set<string>();

export function openHostStore(id: string, encryptionKey: string): HostStore {
  const data = openInstance(id, encryptionKey);
  const records: KeyValue = {
    getString: (key) => data.getString(key),
    set(key, value) {
      if (!forgotten.has(id)) data.set(key, value);
    },
    remove: (key) => data.remove(key),
  };

  const kept: KeptStorage = { ...records, getAllKeys: () => data.getAllKeys() };

  return { id, data, records, outbox: outboxStore(records), kept };
}

/**
 * Wipes everything this iPhone kept for the server. Writes that arrive later, such as a closing
 * screen's save, are dropped. The emptied file stays, because deleting an instance that is open
 * would leave its handle dangling.
 */
export function wipeHostStore(id: string, encryptionKey: string): void {
  forgotten.add(id);
  const opened = openInstance(id, encryptionKey);
  opened.clearAll();
  opened.trim();
}

/** Deletes the plain-text instances older builds wrote. Nothing in this build opens them. */
export function deleteLegacyStores(): void {
  for (const instance of LEGACY_INSTANCES) {
    if (existsMMKV(instance)) deleteMMKV(instance);
  }
}

function openInstance(id: string, encryptionKey: string): MMKV {
  return createMMKV({ id: `nyte.server.${id}`, encryptionKey, encryptionType: "AES-256" });
}
