import type { TailnetStatus } from "../../modules/nyte-tailscale/src/nyte-tailscale.ts";

export type TailnetRoute = "builtIn" | "app";

export type TailnetGate =
  | { readonly kind: "ready" }
  | { readonly kind: "starting" }
  | { readonly kind: "signIn" }
  | { readonly kind: "approval" }
  | { readonly kind: "stopped"; readonly message: string };

const READY: TailnetGate = { kind: "ready" };

const STARTING: TailnetGate = { kind: "starting" };

const SIGN_IN: TailnetGate = { kind: "signIn" };

const APPROVAL: TailnetGate = { kind: "approval" };

/** The route for an install where nobody has chosen one since Nyte kept choices apart. Before that it took any saved Mac for a sign of the Tailscale app, though a reinstall keeps saved Macs too. */
export function settledRoute(before: string | undefined, reachedMac: boolean): TailnetRoute {
  return before !== "builtIn" && reachedMac ? "app" : "builtIn";
}

export function usesTailnet(route: TailnetRoute, url: string): boolean {
  const host = new URL(url).hostname;

  return (
    route === "builtIn" &&
    host !== "localhost" &&
    host !== "[::1]" &&
    !/^127(\.\d{1,3}){3}$/u.test(host)
  );
}

export function tailnetGate(route: TailnetRoute, status: TailnetStatus, url: string): TailnetGate {
  if (!usesTailnet(route, url)) return READY;

  switch (status.state) {
    case "running":
      return READY;
    case "starting":
    case "stopped":
      return STARTING;
    case "needsLogin":
      return SIGN_IN;
    case "needsApproval":
      return APPROVAL;
    case "error":
      return { kind: "stopped", message: status.message };
    default: {
      const exhaustive: never = status;

      return exhaustive;
    }
  }
}

export function sameStatus(a: TailnetStatus, b: TailnetStatus): boolean {
  const before = new Map(Object.entries(a));
  const after = Object.entries(b);

  return before.size === after.length && after.every(([key, value]) => before.get(key) === value);
}

export interface TailnetGates {
  gate(url: string): TailnetGate;
  subscribe(listener: () => void): () => void;
  awake(): Promise<void>;
}

export const NODE_WAKE_BUDGET_MS = 1500;

export function waitForGate<Gate extends TailnetGate>(
  gates: TailnetGates,
  url: string,
  signal: AbortSignal,
  until: (gate: TailnetGate) => gate is Gate,
): Promise<Gate | undefined> {
  if (signal.aborted) return Promise.resolve(undefined);

  return new Promise((resolve) => {
    const finish = (gate: Gate | undefined): void => {
      stop();
      signal.removeEventListener("abort", abort);
      resolve(gate);
    };
    const abort = (): void => finish(undefined);
    const check = (): void => {
      const gate = gates.gate(url);
      if (until(gate)) finish(gate);
    };
    const stop = gates.subscribe(check);
    signal.addEventListener("abort", abort, { once: true });
    check();
  });
}

export function dialReady(
  gates: TailnetGates,
  address: string,
): (signal: AbortSignal) => Promise<void> {
  return async (signal) => {
    await Promise.race([
      gates.awake(),
      new Promise((resolve) => setTimeout(resolve, NODE_WAKE_BUDGET_MS)),
    ]);
    await waitForGate(gates, address, signal, (gate) => gate.kind === "ready");
  };
}
