import { useSyncExternalStore } from "react";
import { createMMKV } from "react-native-mmkv";
import { nyteTailscale } from "../../modules/nyte-tailscale/src/nyte-tailscale.ts";
import type { TailnetStatus } from "../../modules/nyte-tailscale/src/nyte-tailscale.ts";
import { settledRoute, tailnetGate, usesTailnet } from "./tailnet-gate.ts";
import type { TailnetGate, TailnetRoute } from "./tailnet-gate.ts";
import { tailnetSocket } from "./tailnet-socket.ts";
import type { HostSocket } from "./tailnet-socket.ts";

/** This iPhone's way onto the tailnet, and its own node's status. `route` is unset until the saved hosts have loaded. */
export interface TailnetState {
  readonly route: TailnetRoute | undefined;
  readonly status: TailnetStatus;
}

export type SignInResult =
  | { readonly kind: "signedIn" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "failed"; readonly message: string };

const CONTROL_URL = "";

const ROUTE_KEY = "route";

const store = createMMKV({ id: "nyte.tailscale" });

const listeners = new Set<() => void>();

let state: TailnetState = { route: storedRoute(), status: nyteTailscale.status() };

nyteTailscale.addListener("onStatus", (status) => publish({ ...state, status }));

apply();

export const tailnet = {
  snapshot: (): TailnetState => state,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);

    return () => listeners.delete(listener);
  },
  /** Settles the route once the saved hosts are known, keeping the Tailscale app for an iPhone that already paired through it. */
  settle(hasSavedHosts: boolean): void {
    if (state.route !== undefined) return;
    choose(settledRoute(undefined, hasSavedHosts));
  },
  choose,
  /** What a connection to `url` waits on before it can dial. */
  gate: (url: string): TailnetGate => tailnetGate(state.route ?? "builtIn", state.status, url),
  /** Shows Tailscale's sign-in page, starting the node first if it is off. */
  async signIn(): Promise<SignInResult> {
    try {
      const outcome = await nyteTailscale.signIn(CONTROL_URL);

      return outcome === "signedIn" ? { kind: "signedIn" } : { kind: "cancelled" };
    } catch (cause) {
      return { kind: "failed", message: cause instanceof Error ? cause.message : String(cause) };
    }
  },
  /** Signs this iPhone's node out of the tailnet. Hosts reached through it stop answering until the next sign-in. */
  signOut: (): Promise<void> => nyteTailscale.signOut(),
  /** Resolves with the gate on `url` once `until` holds for it, or with undefined once `signal` aborts. */
  waitFor<Gate extends TailnetGate>(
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
        const gate = tailnet.gate(url);
        if (until(gate)) finish(gate);
      };
      const stop = tailnet.subscribe(check);
      signal.addEventListener("abort", abort, { once: true });
      check();
    });
  },
  /**
   * Brings Nyte's node back after the app was in the background or the network changed: starts it
   * if it stopped, then has it check its proxy and rebind. Resolves at once on the Tailscale app's
   * route.
   */
  async wake(): Promise<void> {
    if (state.route !== "builtIn") return;
    await nyteTailscale.start(CONTROL_URL);
    await nyteTailscale.wake();
  },
  /** The HTTP status `url` answers a GET with through the node, or null when nothing answered. */
  probe: (url: string): Promise<number | null> => nyteTailscale.probe(url),
};

/**
 * Opens a socket on a server on the route this iPhone uses: through Nyte's own node, or the
 * phone's network. It fits `webSocketDial`'s `create` for `/api/control`, and a terminal's lane.
 */
export function hostSocket(url: string, protocol?: string): HostSocket {
  return usesTailnet(state.route ?? "builtIn", url)
    ? tailnetSocket(new nyteTailscale.TailnetSocket(url, protocol ?? null))
    : new WebSocket(url, protocol);
}

export function useTailnet(): TailnetState {
  return useSyncExternalStore(tailnet.subscribe, tailnet.snapshot);
}

function choose(route: TailnetRoute): void {
  store.set(ROUTE_KEY, route);
  publish({ ...state, route });
  apply();
}

function apply(): void {
  if (state.route === "builtIn") {
    void nyteTailscale.start(CONTROL_URL).catch((cause: unknown) =>
      publish({
        ...state,
        status: { state: "error", message: cause instanceof Error ? cause.message : String(cause) },
      }),
    );

    return;
  }

  if (state.route === "app" && state.status.state !== "stopped") void nyteTailscale.stop();
}

function storedRoute(): TailnetRoute | undefined {
  const stored = store.getString(ROUTE_KEY);

  return stored === undefined ? undefined : settledRoute(stored, false);
}

function publish(next: TailnetState): void {
  const before = new Map(Object.entries(state.status));
  const status = Object.entries(next.status);
  if (
    next.route === state.route &&
    before.size === status.length &&
    status.every(([key, value]) => before.get(key) === value)
  ) {
    return;
  }
  state = next;

  for (const listener of listeners) listener();
}
