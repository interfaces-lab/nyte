import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { networkPaths } from "../../modules/nyte-network/src/nyte-network.ts";
import { createResume } from "./resume.ts";
import { tailnet } from "./tailnet.ts";

export type Reachability =
  | { readonly kind: "online" }
  | { readonly kind: "offline"; readonly since: number };

const ONLINE: Reachability = { kind: "online" };

const listeners = new Set<() => void>();

const wakes = new Set<() => void>();

const resumes = new Set<() => void>();

let reachability: Reachability = ONLINE;

const resume = createResume({
  backgrounded: AppState.currentState === "background",
  wakeNode: () => tailnet.wake(),
  resume: () => {
    for (const listener of resumes) listener();
  },
  wake: () => {
    for (const wake of wakes) wake();
  },
});

networkPaths.addListener("onChange", (path) => {
  reachability = path.satisfied
    ? ONLINE
    : reachability.kind === "offline"
      ? reachability
      : { kind: "offline", since: Date.now() };

  for (const listener of listeners) listener();
  resume.path(path);
});

AppState.addEventListener("change", (state) => {
  resume.appState(state);
  for (const listener of listeners) listener();
});

export const network = {
  snapshot: (): Reachability => reachability,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);

    return () => listeners.delete(listener);
  },
  /**
   * Calls `listener` once the tailnet node has woken after a return from the background, or after
   * the phone comes back online or moves to other interfaces.
   */
  onWake: (listener: () => void): (() => void) => {
    wakes.add(listener);

    return () => wakes.delete(listener);
  },
  /** Calls `listener` the moment the app returns from the background, as the node starts waking. */
  onResume: (listener: () => void): (() => void) => {
    resumes.add(listener);

    return () => resumes.delete(listener);
  },
  /** Whether the app is in front, as {@link useForeground} reads it. */
  foreground: (): boolean => resume.foreground(),
};

export function useReachability(): Reachability {
  return useSyncExternalStore(network.subscribe, network.snapshot);
}

/** Whether the app is in front: anything but the background, so a sheet over it still counts. */
export function useForeground(): boolean {
  return useSyncExternalStore(network.subscribe, resume.foreground);
}
