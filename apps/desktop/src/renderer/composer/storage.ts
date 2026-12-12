import { toast } from "@nyte-ai/ui/toast";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { listenerSet } from "../markdown/listeners.ts";

type StorageArea = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function localArea(): Storage | undefined {
  return globalThis.window === undefined ? undefined : window.localStorage;
}

function readStored<S extends TSchema, Fallback>(
  area: StorageArea | undefined,
  key: string,
  schema: S,
  fallback: Fallback,
): Static<S> | Fallback {
  const raw = area?.getItem(key) ?? null;

  if (raw === null) return fallback;
  const value = parseJson(raw);

  return Value.Check(schema, value) ? value : fallback;
}

function writeStored(area: StorageArea | undefined, key: string, value: unknown): void {
  if (area === undefined) return;
  const text = JSON.stringify(value);

  guardWrite(() => area.setItem(key, text));
}

function guardWrite(write: () => void): void {
  try {
    write();
  } catch {
    toast.add({
      type: "error",
      id: "storage-full",
      title: "Storage is full",
      description: "Some changes won't be kept after a reload.",
    });
  }
}

const UNREADABLE = Symbol("unreadable");

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return UNREADABLE;
  }
}

interface Persisted<T> {
  readonly get: () => T;
  readonly set: (value: T) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export function persisted<S extends TSchema, Fallback>(
  key: string,
  schema: S,
  fallback: Fallback,
  area: StorageArea | undefined = localArea(),
): Persisted<Static<S> | Fallback> {
  const listeners = listenerSet();
  let loaded: { readonly value: Static<S> | Fallback } | undefined;

  const publish = (value: Static<S> | Fallback): void => {
    loaded = { value };
    listeners.notify();
  };

  return {
    get: () => (loaded ??= { value: readStored(area, key, schema, fallback) }).value,
    set(value) {
      publish(value);
      writeStored(area, key, value);
    },
    subscribe: listeners.subscribe,
  };
}
