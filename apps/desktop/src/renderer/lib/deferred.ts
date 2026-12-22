import { useSyncExternalStore } from "react";
import { listenerSet } from "./listener-set.ts";

export type Loaded<Module> =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "ready"; readonly module: Module };

export interface Deferred<Module> {
  readonly load: () => Promise<Module>;
  readonly read: () => Loaded<Module>;
  readonly subscribe: (listener: () => void) => () => void;
}

export function deferred<Module>(request: () => Promise<Module>): Deferred<Module> {
  const { subscribe, notify } = listenerSet();
  let state: Loaded<Module> = { kind: "loading" };

  return {
    async load() {
      if (state.kind === "ready") return state.module;

      if (state.kind === "failed") {
        state = { kind: "loading" };
        notify();
      }

      try {
        const module = await request();

        state = { kind: "ready", module };

        return module;
      } catch (cause) {
        state = { kind: "failed" };
        throw cause;
      } finally {
        notify();
      }
    },
    read: () => state,
    subscribe,
  };
}

export function useDeferred<Module>({ read, subscribe }: Deferred<Module>): Loaded<Module> {
  return useSyncExternalStore(subscribe, read, read);
}
