import { createMMKV } from "react-native-mmkv";
import type { MMKV } from "react-native-mmkv";
import type { OutboxStore } from "@nyte-ai/sdk/connect";
import type { KeptStorage } from "./kept.ts";
import { outboxStore } from "./saved.ts";
import type { KeyValue } from "./saved.ts";

export interface HostStore {
  readonly id: string;
  readonly records: KeyValue;
  readonly data: MMKV;
  readonly outbox: OutboxStore;
  readonly kept: KeptStorage;
}

const wipes = new Map<string, number>();

export function openHostStore(id: string, encryptionKey: string): HostStore {
  const data = openInstance(id, encryptionKey);
  const opened = wipes.get(id);
  const forgotten = (): boolean => wipes.get(id) !== opened;
  const records: KeyValue = {
    getString: (key) => data.getString(key),
    set(key, value) {
      if (!forgotten()) data.set(key, value);
    },
    remove: (key) => !forgotten() && data.remove(key),
  };

  const kept: KeptStorage = { ...records, getAllKeys: () => data.getAllKeys() };

  return { id, data, records, outbox: outboxStore(records), kept };
}

/** The emptied file stays, because deleting an instance that is open would leave its handle dangling. */
export function wipeHostStore(id: string, encryptionKey: string): void {
  wipes.set(id, (wipes.get(id) ?? 0) + 1);
  const opened = openInstance(id, encryptionKey);
  opened.clearAll();
  opened.trim();
}

function openInstance(id: string, encryptionKey: string): MMKV {
  return createMMKV({ id: `nyte.server.${id}`, encryptionKey, encryptionType: "AES-256" });
}
