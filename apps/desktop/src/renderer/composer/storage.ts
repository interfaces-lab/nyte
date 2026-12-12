import { toast } from "@nyte-ai/ui/toast";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { listenerSet } from "../markdown/listeners.ts";

interface Persisted<T> {
  readonly get: () => T;
  readonly set: (value: T) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export function persisted<S extends TSchema, Fallback>(
  key: string,
  schema: S,
  fallback: Fallback,
): Persisted<Static<S> | Fallback> {
  const area = globalThis.window === undefined ? undefined : window.localStorage;
  const listeners = listenerSet();
  let loaded: { readonly value: Static<S> | Fallback } | undefined;

  return {
    get() {
      if (loaded === undefined) {
        const raw = area?.getItem(key) ?? null;
        let value: unknown;
        try {
          value = raw === null ? undefined : JSON.parse(raw);
        } catch {
          value = undefined;
        }
        loaded = { value: Value.Check(schema, value) ? value : fallback };
      }
      return loaded.value;
    },
    set(value) {
      loaded = { value };
      listeners.notify();
      try {
        area?.setItem(key, JSON.stringify(value));
      } catch {
        toast.add({
          type: "error",
          id: "storage-full",
          title: "Storage is full",
          description: "Some changes won't be kept after a reload.",
        });
      }
    },
    subscribe: listeners.subscribe,
  };
}
