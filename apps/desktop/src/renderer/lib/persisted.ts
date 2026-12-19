import { toast } from "@nyte-ai/ui/toast";
import { useSyncExternalStore } from "react";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { listenerSet } from "./listener-set.ts";

/** A value kept in local storage that a component can read, change and watch. */
export interface Persisted<T> {
  readonly get: () => T;
  readonly set: (value: T) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * The JSON value under `key` in local storage. A stored value that doesn't match `schema` reads as
 * `fallback`. A change made in another window of the app reaches subscribers through the `storage`
 * event. A write that doesn't fit shows a toast and keeps the value for this page only.
 */
export function persisted<S extends TSchema, Fallback>(
  key: string,
  schema: S,
  fallback: Fallback,
): Persisted<Static<S> | Fallback> {
  const area = globalThis.window === undefined ? undefined : window.localStorage;
  const listeners = listenerSet();
  let loaded: { readonly value: Static<S> | Fallback } | undefined;

  // WARNING: another window of this origin, such as Settings, changes the value under this one; only the `storage` event says so.
  if (area !== undefined) {
    window.addEventListener("storage", (event) => {
      if (event.storageArea !== area || (event.key !== null && event.key !== key)) return;
      loaded = undefined;
      listeners.notify();
    });
  }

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

/** The value of `store`, rendering again whenever it changes. */
export function usePersisted<T>(store: Persisted<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
