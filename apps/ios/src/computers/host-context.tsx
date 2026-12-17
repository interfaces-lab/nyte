import { createContext, use, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { AppState } from "react-native";
import Constants from "expo-constants";
import { deleteItemAsync, getItemAsync, setItemAsync } from "expo-secure-store";
import { open, webSocketDial } from "@nyte-ai/sdk/connect";
import type { Connection, Dial } from "@nyte-ai/sdk/connect";
import { attachmentUpload } from "../media/attachment-upload.ts";
import { discardAttachment } from "../media/files-picker.ts";
import { deleteLegacyStores, openHostStore, wipeHostStore } from "../store/host-store.ts";
import type { HostStore } from "../store/host-store.ts";
import { loadStoreKey } from "../store/store-key.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { controlUrl } from "./connection.ts";
import type { SavedHost } from "./connection.ts";
import { createSavedHostStore } from "./connection-store.ts";
import { hostUpload, serverUrl } from "./host-http.ts";
import { presentHost, selectLive } from "./host-presentation.ts";
import type { HostPresentation, HostPresentationStore } from "./host-presentation.ts";
import { hostUnavailableReason, statusCopy } from "./host-status.ts";
import type { HostStatus, StatusCopy } from "./host-status.ts";
import { network } from "./network.ts";
import { controlSocket, tailnet } from "./tailnet.ts";
import { dialReady } from "./tailnet-gate.ts";

/** The name this iPhone asks to pair under, as the Mac lists it. */
export const DEVICE_NAME = Constants.deviceName ?? "iPhone";

/**
 * The active host's connection and store. Both exist from launch, whether or not the host answers;
 * the connection dials only once the route to the host is up.
 */
export interface HostRuntime {
  readonly host: SavedHost;
  /** The app's one connection to the server, for every call, watch and send. */
  readonly connection: Connection;
  readonly store: HostStore;
  /** The host as indicators draw it, which a brief loss leaves as it was. */
  readonly presentation: HostPresentationStore;
  /** Counts the connections opened since launch, so a tree keyed by it starts over on a new one. */
  readonly epoch: number;
}

/** What the root gate draws: startup, recovery, pairing or the active server. */
export type ActiveHostState =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "pairing"; readonly notice: string | undefined }
  | { readonly kind: "ready"; readonly runtime: HostRuntime; readonly hosts: readonly SavedHost[] };

const RESTORE_RETRY_MS = 350;
const UNREADABLE_NOTICE = "Pair with your Mac again to restore access.";
const SEEN_KEY = "seen";

const savedHosts = createSavedHostStore({
  read: () => getItemAsync("nyte.host"),
  write: (text) => setItemAsync("nyte.host", text),
  remove: () => deleteItemAsync("nyte.host"),
});

const listeners = new Set<() => void>();
let state: ActiveHostState = { kind: "loading" };
let storeKey: string | undefined;
let running:
  | {
      readonly runtime: HostRuntime;
      readonly route: string | undefined;
      readonly following: AbortController;
    }
  | undefined;
let loaded = false;
let retried = false;
let opened = 0;
let route = tailnet.snapshot().route;

savedHosts.subscribe(follow);
network.onResume(() => running?.runtime.connection.resume());
AppState.addEventListener("change", (next) => {
  if (next === "active" && state.kind === "unavailable") void retryHostRestore();
});
network.onWake(() => running?.runtime.connection.wake());
tailnet.subscribe(() => {
  if (route === tailnet.snapshot().route) return;
  route = tailnet.snapshot().route;
  follow();
});

/** A {@link Dial} to the control socket at `address`, through the route this iPhone uses. */
export function controlDial(address: string): Dial {
  return webSocketDial(controlUrl(address), { create: controlSocket });
}

/**
 * Saves a host that just paired and makes it active, on a new connection: one refused before
 * pairing again stays refused. Rejects when the Keychain does.
 */
export async function savePairedHost(host: SavedHost): Promise<void> {
  if (running?.runtime.host.id === host.id) stopRunning();
  await savedHosts.save(host);
}

export function switchHost(host: SavedHost): Promise<void> {
  return savedHosts.select(host.id);
}

/** The id of the host the app shows now, if any. */
export function activeHostId(): string | undefined {
  const saved = savedHosts.getSnapshot();
  return saved.kind === "saved" ? saved.active.id : undefined;
}

/** Removes the host from the Keychain, then wipes everything this iPhone kept for it. */
export async function forgetHost(host: SavedHost): Promise<void> {
  if (storeKey === undefined) throw new Error("Saved connections aren’t available.");
  await savedHosts.remove(host.id);
  wipeHostStore(host.id, storeKey);
}

/** When this iPhone last had the server's answer, by its own clock. */
export function lastSeen(store: HostStore): number | undefined {
  const text = store.records.getString(SEEN_KEY);
  return text === undefined ? undefined : Number(text);
}

function follow(): void {
  if (storeKey === undefined) return;
  const hosts = savedHosts.getSnapshot();
  if (hosts.kind === "loading") return;
  if (hosts.kind === "unavailable") return restoreFailed();

  tailnet.settle(hosts.kind === "saved");

  if (hosts.kind !== "saved") {
    stopRunning();
    publish({ kind: "pairing", notice: hosts.kind === "none" ? undefined : UNREADABLE_NOTICE });
    return;
  }

  let runtime: HostRuntime;
  try {
    runtime = runtimeFor(hosts.active, storeKey);
  } catch {
    restoreFailed();
    return;
  }
  publish({ kind: "ready", runtime, hosts: hosts.hosts });
}

function runtimeFor(host: SavedHost, key: string): HostRuntime {
  const current = running;

  if (
    current !== undefined &&
    current.route === route &&
    current.runtime.host.id === host.id &&
    current.runtime.host.address === host.address
  ) {
    if (current.runtime.host === host) return current.runtime;
    running = { ...current, runtime: { ...current.runtime, host } };
    return running.runtime;
  }

  stopRunning();
  const store = openHostStore(host.id, key);
  const connection = open(controlDial(host.address), {
    server: host.id,
    ready: dialReady(tailnet, host.address),
    outbox: store.outbox,
    upload: attachmentUpload({
      url: (path) => serverUrl(host.address, path),
      put: hostUpload,
      discard: discardAttachment,
    }),
  });
  const presentation = presentHost({
    state: connection.state,
    path: { get: network.snapshot, subscribe: network.subscribe },
    foreground: { get: network.foreground, subscribe: network.subscribe },
    gate: { get: () => tailnet.gate(host.address), subscribe: tailnet.subscribe },
    seen: (at) => store.records.set(SEEN_KEY, String(at)),
  });

  const following = new AbortController();
  void followSavedHost(connection, host.id, following.signal).catch(() => undefined);

  opened += 1;
  running = { runtime: { host, connection, store, presentation, epoch: opened }, route, following };
  return running.runtime;
}

async function followSavedHost(
  connection: Connection,
  id: string,
  signal: AbortSignal,
): Promise<void> {
  for await (const said of connection.watch("server.watch", {}, { signal })) {
    await savedHosts.follow(id, said).catch(() => undefined);
  }
}

function stopRunning(): void {
  running?.following.abort();
  running?.runtime.presentation.close();
  running?.runtime.connection.close();
  running = undefined;
}

function publish(next: ActiveHostState): void {
  state = next;
  for (const listener of listeners) listener();
}

function restoreFailed(): void {
  if (retried || state.kind !== "loading") {
    publish({ kind: "unavailable" });
    return;
  }
  retried = true;
  setTimeout(() => {
    if (state.kind === "loading") void retryHostRestore();
  }, RESTORE_RETRY_MS);
}

export async function retryHostRestore(): Promise<void> {
  if (state.kind === "unavailable") publish({ kind: "loading" });
  if (storeKey === undefined) {
    try {
      [storeKey] = await Promise.all([loadStoreKey(), savedHosts.load()]);
    } catch {
      return restoreFailed();
    }
  } else if (savedHosts.getSnapshot().kind === "unavailable") {
    return savedHosts.load();
  }
  follow();
}

const activeHost = {
  getSnapshot: (): ActiveHostState => state,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  load: (): void => {
    if (loaded) return;
    loaded = true;
    deleteLegacyStores();
    void retryHostRestore();
  },
};

/** The active host as every screen under the gate sees it. */
export interface ActiveHost extends HostRuntime {
  readonly hosts: readonly SavedHost[];
}

const HostContext = createContext<ActiveHost | undefined>(undefined);

export function HostProvider({
  runtime,
  hosts,
  children,
}: {
  runtime: HostRuntime;
  hosts: readonly SavedHost[];
  children: ReactNode;
}) {
  return <HostContext value={{ ...runtime, hosts }}>{children}</HostContext>;
}

export function useHost(): ActiveHost {
  const host = use(HostContext);
  if (host === undefined) throw new Error("The host connection is not available.");
  return host;
}

/** The app's one connection to the active server. */
export function useConnection(): Connection {
  return useHost().connection;
}

/** What the root gate draws, loading the saved hosts on first use. */
export function useActiveHost(): ActiveHostState {
  useMountEffect(() => activeHost.load());
  return useSyncExternalStore(activeHost.subscribe, activeHost.getSnapshot);
}

/** What `select` picks from the active host as indicators draw it, rendering again only when that changes. */
export function useHostPresentation<T>(select: (shown: HostPresentation) => T): T {
  const { presentation } = useHost();

  return useSyncExternalStore(presentation.subscribe, () => select(presentation.get()));
}

/** Whether the host shows as answering, which a brief loss leaves true. */
export function useHostLive(): boolean {
  return useHostPresentation(selectLive);
}

/** Why an action that needs the host can't run now, as the screen shows it, or undefined when it can. */
export function useHostUnavailable(): string | undefined {
  const name = useHost().host.name;

  return useHostPresentation((shown) => hostUnavailableReason(shown.status, name));
}

const SYNCING: HostStatus = { kind: "syncing" };

/**
 * The active host's status and its words, the one source every connection indicator reads.
 * `fresh` says whether what the screen shows is current; a surface that shows no host data leaves
 * it true.
 */
export function useHostStatus(fresh = true): {
  readonly status: HostStatus;
  readonly copy: StatusCopy;
} {
  const name = useHost().host.name;
  const shown = useHostPresentation((presented) => presented.status);
  const status = shown.kind === "live" && !fresh ? SYNCING : shown;

  return { status, copy: statusCopy(status, name) };
}
