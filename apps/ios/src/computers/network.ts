import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { networkPaths } from "../../modules/nyte-network/src/nyte-network.ts";
import type { NetworkPath } from "../../modules/nyte-network/src/nyte-network.ts";
import { tailnet } from "./tailnet.ts";

export type Reachability =
  | { readonly kind: "online" }
  | { readonly kind: "offline"; readonly since: number };

const ONLINE: Reachability = { kind: "online" };

const listeners = new Set<() => void>();

const wakes = new Set<() => void>();

let reachability: Reachability = ONLINE;

let path: NetworkPath | undefined;

let backgrounded = AppState.currentState === "background";

let recovering: Promise<void> | undefined;

networkPaths.addListener("onChange", (next) => {
  const before = path;
  path = next;

  reachability = next.satisfied
    ? ONLINE
    : reachability.kind === "offline"
      ? reachability
      : { kind: "offline", since: Date.now() };

  for (const listener of listeners) listener();

  if (
    before !== undefined &&
    next.satisfied &&
    (!before.satisfied || before.interfaces !== next.interfaces)
  ) {
    recover();
  }
});

AppState.addEventListener("change", (next) => {
  if (next === "background") {
    backgrounded = true;
  } else if (next === "active" && backgrounded) {
    backgrounded = false;
    recover();
  }
});

/** Wakes the node, then every `onWake` listener, once; a trigger while that runs joins it. */
function recover(): void {
  recovering ??= tailnet
    .wake()
    .catch(() => undefined)
    .then(() => {
      recovering = undefined;
      for (const wake of wakes) wake();
    });
}

export const network = {
  snapshot: (): Reachability => reachability,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);

    return () => listeners.delete(listener);
  },
  /**
   * Calls `listener` after a return from the background, and after the phone comes back online
   * or moves to other interfaces, once the tailnet node has woken for it. A sheet or Control
   * Center over the app, or a path event that changes nothing, calls nothing.
   */
  onWake: (listener: () => void): (() => void) => {
    wakes.add(listener);

    return () => wakes.delete(listener);
  },
};

export function useReachability(): Reachability {
  return useSyncExternalStore(network.subscribe, network.snapshot);
}
