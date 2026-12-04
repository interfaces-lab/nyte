import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import { networkPaths } from "../../modules/nyte-network/src/nyte-network.ts";

export type Reachability =
  | { readonly kind: "online" }
  | { readonly kind: "offline"; readonly since: number };

/** Why the phone may reach its host again: it came back to the foreground, or its network path changed and is usable. */
export type Wake = "foreground" | "path";

const ONLINE: Reachability = { kind: "online" };

const listeners = new Set<() => void>();

const wakes = new Set<(wake: Wake) => void>();

let reachability: Reachability = ONLINE;

let heard = false;

networkPaths?.addListener("onChange", (path) => {
  const changed = heard;
  heard = true;

  reachability = path.satisfied
    ? ONLINE
    : reachability.kind === "offline"
      ? reachability
      : { kind: "offline", since: Date.now() };

  for (const listener of listeners) listener();

  if (!changed || !path.satisfied) return;

  for (const wake of wakes) wake("path");
});

AppState.addEventListener("change", (state) => {
  if (state !== "active") return;

  for (const wake of wakes) wake("foreground");
});

export const network = {
  snapshot: (): Reachability => reachability,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);

    return () => listeners.delete(listener);
  },
  /** Calls `listener` on every return to the foreground, and on every network path change that leaves the phone online. */
  onWake: (listener: (wake: Wake) => void): (() => void) => {
    wakes.add(listener);

    return () => wakes.delete(listener);
  },
};

export function useReachability(): Reachability {
  return useSyncExternalStore(network.subscribe, network.snapshot);
}
