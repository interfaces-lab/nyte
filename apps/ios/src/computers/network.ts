import { AppState } from "react-native";
import { nyteTailscale } from "../../modules/nyte-tailscale/src/nyte-tailscale.ts";
import { networkPaths } from "../../modules/nyte-network/src/nyte-network.ts";
import { recoveries } from "./recoveries.ts";
import { createResume } from "./resume.ts";
import { NODE_WAKE_BUDGET_MS } from "./tailnet-gate.ts";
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
  usesNode: () => tailnet.snapshot().route === "builtIn",
  began: (reason, awayMs) => recoveries.begin(reason, awayMs),
  wakeNode: (awayMs) => tailnet.wake(awayMs).finally(() => recoveries.mark("node")),
  resume: () => {
    for (const listener of resumes) listener();
  },
  wake: () => {
    for (const wake of wakes) wake();
  },
  nodeWakeBudgetMs: NODE_WAKE_BUDGET_MS,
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

nyteTailscale.addListener("onReturn", () => resume.returning());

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
  onWake: (listener: () => void): (() => void) => {
    wakes.add(listener);

    return () => wakes.delete(listener);
  },
  onResume: (listener: () => void): (() => void) => {
    resumes.add(listener);

    return () => resumes.delete(listener);
  },
  foreground: (): boolean => resume.foreground(),
};
