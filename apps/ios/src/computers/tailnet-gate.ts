// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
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

/** Whether `hostname` is this device itself: `localhost`, `127.0.0.0/8` or `[::1]`. */
export function pointsAtThisDevice(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || /^127(\.\d{1,3}){3}$/u.test(hostname);
}

/** The route a stored preference names. With none stored, an iPhone that already has hosts keeps the Tailscale app it paired them through, and a new one uses Nyte's own node. */
export function settledRoute(stored: string | undefined, hasSavedHosts: boolean): TailnetRoute {
  if (stored === "builtIn" || stored === "app") return stored;

  return hasSavedHosts ? "app" : "builtIn";
}

/** Whether a connection to `url` goes through Nyte's own node. This device's own addresses never do. */
export function usesTailnet(route: TailnetRoute, url: string): boolean {
  return route === "builtIn" && !pointsAtThisDevice(new URL(url).hostname);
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
