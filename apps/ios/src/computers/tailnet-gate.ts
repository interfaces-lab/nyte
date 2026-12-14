import type { TailnetStatus } from "../../modules/nyte-tailscale/src/nyte-tailscale.ts";

/**
 * How this iPhone joins the tailnet. `builtIn` is Nyte's own device on it, signed in inside Nyte.
 * `app` is the Tailscale app's VPN, which Nyte then reaches hosts through like any other network.
 */
export type TailnetRoute = "builtIn" | "app";

/**
 * What a host connection waits on before it can dial. `ready` waits on nothing: the route is the
 * Tailscale app, the host is this device, or Nyte's node is on the tailnet. `signIn` and `approval`
 * need a person, and `stopped` is a node that failed, with why.
 */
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

/** The route a stored preference names. With none stored, an iPhone that already has hosts keeps the Tailscale app it paired them through, and a new one uses Nyte's own node. */
export function settledRoute(stored: string | undefined, hasSavedHosts: boolean): TailnetRoute {
  if (stored === "builtIn" || stored === "app") return stored;

  return hasSavedHosts ? "app" : "builtIn";
}

/** Whether a connection to `url` goes through Nyte's own node. This device's own addresses never do. */
export function usesTailnet(route: TailnetRoute, url: string): boolean {
  const host = new URL(url).hostname;

  return (
    route === "builtIn" &&
    host !== "localhost" &&
    host !== "[::1]" &&
    !/^127(\.\d{1,3}){3}$/u.test(host)
  );
}

/**
 * How a socket to `url` opens: through Nyte's own node, or React Native's `WebSocket` on the phone's
 * network. Through the node, the control socket asks the server to deflate its large binary
 * messages with `deflate=1`, and the native socket `inflates` them before JavaScript sees them.
 * React Native's `WebSocket` can't, so it never asks, and neither does a terminal's lane.
 */
export type SocketPlan =
  | { readonly via: "tailnet"; readonly url: string; readonly inflates: boolean }
  | { readonly via: "network"; readonly url: string };

/** A socket to the server: the `control` socket, or a terminal's `lane` on `/api/data`. */
export type SocketKind = "control" | "lane";

export function socketPlan(route: TailnetRoute, url: string, kind: SocketKind): SocketPlan {
  if (!usesTailnet(route, url)) return { via: "network", url };
  if (kind === "lane") return { via: "tailnet", url, inflates: false };

  return { via: "tailnet", url: `${url}${url.includes("?") ? "&" : "?"}deflate=1`, inflates: true };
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

/** Whether two node statuses say the same; the native side sends a new object each time. */
export function sameStatus(a: TailnetStatus, b: TailnetStatus): boolean {
  const before = new Map(Object.entries(a));
  const after = Object.entries(b);

  return before.size === after.length && after.every(([key, value]) => before.get(key) === value);
}

/** The gate on each host, and word when it may have changed. `tailnet` fits it. */
export interface TailnetGates {
  gate(url: string): TailnetGate;
  subscribe(listener: () => void): () => void;
}

/** Resolves with the gate on `url` once `until` holds for it, or with undefined once `signal` aborts. */
export function waitForGate<Gate extends TailnetGate>(
  gates: TailnetGates,
  url: string,
  signal: AbortSignal,
  until: (gate: TailnetGate) => gate is Gate,
): Promise<Gate | undefined> {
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

/**
 * What a connection to the host at `address` waits on before each dial, as `open`'s `ready`: the
 * gate opening. It waits through starting, sign-in, approval and a stopped node, and ends when the
 * connection closes, such as on a host switch.
 */
export function dialReady(
  gates: TailnetGates,
  address: string,
): (signal: AbortSignal) => Promise<void> {
  return async (signal) => {
    await waitForGate(gates, address, signal, (gate) => gate.kind === "ready");
  };
}
