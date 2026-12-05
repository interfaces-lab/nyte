import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { createMMKV } from "react-native-mmkv";
import type { OpenWireSocket } from "@nyte-ai/sdk/client";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import { nyteTailscale } from "../../modules/nyte-tailscale/src/nyte-tailscale.ts";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import type { TailnetStatus } from "../../modules/nyte-tailscale/src/nyte-tailscale.ts";
import { nativeSocket } from "./live.ts";
import { settledRoute, tailnetGate, usesTailnet } from "./tailnet-gate.ts";
import type { TailnetGate, TailnetRoute } from "./tailnet-gate.ts";
import { wireSocket } from "./tailnet-socket.ts";

export type { TailnetStatus };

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

const START_WITHIN_MS = 15_000;

const store = createMMKV({ id: "nyte.tailscale" });

const listeners = new Set<() => void>();

let state: TailnetState = { route: storedRoute(), status: nyteTailscale.status() };

nyteTailscale.addListener("onStatus", (status) => publish({ ...state, status }));

AppState.addEventListener("change", (next) => {
  if (next !== "active" || state.route !== "builtIn") return;

  void nyteTailscale
    .start(CONTROL_URL)
    .then(() => nyteTailscale.wake())
    .catch(() => undefined);
});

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
  /** Resolves once the node is past starting, or after a while, or when `signal` aborts. */
  settled(signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        stop();
        signal.removeEventListener("abort", done);
        resolve();
      };
      const check = (): void => {
        if (state.status.state !== "starting" && state.status.state !== "stopped") done();
      };
      const timer = setTimeout(done, START_WITHIN_MS);
      const stop = tailnet.subscribe(check);
      signal.addEventListener("abort", done, { once: true });
      check();
    });
  },
  /** The HTTP status `url` answers a GET with through the node, or null when nothing answered. */
  probe: (url: string): Promise<number | null> => nyteTailscale.probe(url),
};

/** Opens a host's sockets on the route this iPhone uses: through Nyte's own node, or the phone's network. */
export const hostSocket: OpenWireSocket = (url, protocol) =>
  usesTailnet(state.route ?? "builtIn", url)
    ? wireSocket(new nyteTailscale.TailnetSocket(url, protocol))
    : nativeSocket(url, protocol);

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
  if (next.route === state.route && next.status === state.status) return;
  state = next;

  for (const listener of listeners) listener();
}
