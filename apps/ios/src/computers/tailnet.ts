import { useSyncExternalStore } from "react";
import { createMMKV } from "react-native-mmkv";
import { nyteTailscale } from "../../modules/nyte-tailscale/src/nyte-tailscale.ts";
import type { TailnetStatus } from "../../modules/nyte-tailscale/src/nyte-tailscale.ts";
import { sameStatus, settledRoute, tailnetGate, usesTailnet } from "./tailnet-gate.ts";
import type { TailnetGate, TailnetRoute } from "./tailnet-gate.ts";
import { tailnetSocket } from "./tailnet-socket.ts";
import type { HostSocket } from "./tailnet-socket.ts";

export interface TailnetState {
  readonly route: TailnetRoute | undefined;
  readonly status: TailnetStatus;
}

export type SignInResult =
  | { readonly kind: "signedIn" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "failed"; readonly message: string };

const CONTROL_URL = "";

const ROUTE_KEY = "chosenRoute";

const ROUTE_BEFORE_KEY = "route";

const store = createMMKV({ id: "nyte.tailscale" });

const listeners = new Set<() => void>();

let state: TailnetState = { route: storedRoute(), status: nyteTailscale.status() };

let waking: Promise<void> = Promise.resolve();

nyteTailscale.addListener("onStatus", (status) => publish({ ...state, status }));

apply();

export const tailnet = {
  snapshot: (): TailnetState => state,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);

    return () => listeners.delete(listener);
  },
  settle(reachedMac: () => boolean): void {
    if (state.route !== undefined) return;
    choose(settledRoute(store.getString(ROUTE_BEFORE_KEY), reachedMac()));
  },
  choose,
  gate: (url: string): TailnetGate => tailnetGate(state.route ?? "builtIn", state.status, url),
  async signIn(): Promise<SignInResult> {
    try {
      const outcome = await nyteTailscale.signIn(CONTROL_URL);

      return outcome === "signedIn" ? { kind: "signedIn" } : { kind: "cancelled" };
    } catch (cause) {
      return { kind: "failed", message: cause instanceof Error ? cause.message : String(cause) };
    }
  },
  signOut: (): Promise<void> => nyteTailscale.signOut(),
  forgetLaunch: (): void => nyteTailscale.forgetLaunch(),
  wake(awayMs: number): Promise<void> {
    if (state.route !== "builtIn") return Promise.resolve();
    const run = nyteTailscale.start(CONTROL_URL).then(() => nyteTailscale.wake(awayMs));
    waking = run.catch(() => undefined);

    return run;
  },
  awake: (): Promise<void> => waking,
  probe: (url: string): Promise<number | null> => nyteTailscale.probe(url),
};

export function hostSocket(url: string, protocol?: string): HostSocket {
  return usesTailnet(state.route ?? "builtIn", url)
    ? tailnetSocket(new nyteTailscale.TailnetSocket(url, protocol ?? null, false))
    : new WebSocket(url, protocol);
}

export function controlSocket(url: string): HostSocket {
  return usesTailnet(state.route ?? "builtIn", url)
    ? tailnetSocket(
        new nyteTailscale.TailnetSocket(
          `${url}${url.includes("?") ? "&" : "?"}deflate=1`,
          null,
          true,
        ),
      )
    : new WebSocket(url);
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

  return stored === "builtIn" || stored === "app" ? stored : undefined;
}

function publish(next: TailnetState): void {
  if (next.route === state.route && sameStatus(next.status, state.status)) return;
  state = next;

  for (const listener of listeners) listener();
}
