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

/** Replaces what the host `to` saved with a copy of what `from` saved, for a host that takes another's place. */
export function copyHostStore(from: string, to: string, encryptionKey: string): void {
  const source = openInstance(from, encryptionKey);
  const target = openInstance(to, encryptionKey);
  target.clearAll();
  for (const key of source.getAllKeys()) {
    const value = source.getString(key);
    if (value !== undefined) target.set(key, value);
  }
}

function openInstance(id: string, encryptionKey: string): MMKV {
  return createMMKV({ id: `nyte.server.${id}`, encryptionKey, encryptionType: "AES-256" });
}
