import { createContext, use, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { AppState } from "react-native";
import { deleteItemAsync, getItem, setItemAsync } from "expo-secure-store";
import { open, webSocketDial } from "@nyte-ai/sdk/connect";
import type { Connection, Dial, SavedHost } from "@nyte-ai/sdk/connect";
import { connect } from "@nyte-ai/sdk/server";
import { nyteNative } from "../../modules/nyte-native/src/nyte-native.ts";
import { attachmentUpload } from "../media/attachment-upload.ts";
import { discardAttachment } from "../media/files-picker.ts";
import { copyHostStore, openHostStore, wipeHostStore } from "../store/host-store.ts";
import type { HostStore } from "../store/host-store.ts";
import { loadStoreKey } from "../store/store-key.ts";
import { controlUrl } from "./connection.ts";
import { createSavedHostStore, pairedPlace } from "./connection-store.ts";
import { hostForwards } from "./forwarded-page.ts";
import type { Forwards } from "./forwards.ts";
import { hostUpload, serverUrl } from "./host-http.ts";
import { presentHost, selectLive } from "./host-presentation.ts";
import type { HostPresentation, HostPresentationStore } from "./host-presentation.ts";
import { hostUnavailableReason, statusCopy, statusShown } from "./host-status.ts";
import type { HostStatus, StatusCopy } from "./host-status.ts";
import { network } from "./network.ts";
import { recoveries } from "./recoveries.ts";
import { controlSocket, tailnet } from "./tailnet.ts";
import { dialReady } from "./tailnet-gate.ts";

export interface HostRuntime {
  readonly host: SavedHost;
  readonly connection: Connection;
  readonly store: HostStore;
  readonly presentation: HostPresentationStore;
  readonly forwards: Forwards;
  readonly epoch: number;
}

export type ActiveHostState =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "pairing"; readonly notice: string | undefined }
  | { readonly kind: "ready"; readonly runtime: HostRuntime; readonly hosts: readonly SavedHost[] };

const RESTORE_RETRY_MS = 350;
const UNREADABLE_NOTICE = "Pair with your Mac again to restore access.";
const SEEN_KEY = "seen";

const savedHosts = createSavedHostStore({
  read: async () => getItem("nyte.host"),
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
  markNode();
  if (route === tailnet.snapshot().route) return;
  route = tailnet.snapshot().route;
  follow();
});

function markNode(): void {
  if (tailnet.snapshot().status.state === "running") recoveries.mark("node");
}

export function controlDial(address: string): Dial {
  return webSocketDial(controlUrl(address), {
    create: (url) => {
      recoveries.dialled();
      const socket = controlSocket(url);
      socket.addEventListener("open", () => recoveries.mark("socket"));

      return socket;
    },
  });
}

/** Saves a host the phone just paired with in the place of the saved one it replaces, and carries over what that one saved on the phone. */
export async function savePairedHost(host: SavedHost): Promise<void> {
  const saved = savedHosts.getSnapshot();
  const place = saved.kind === "saved" ? pairedPlace(saved.hosts, host) : undefined;
  const again = place !== undefined && running?.runtime.host.id === place.id;
  const key = storeKey;
  const moved = place !== undefined && place.id !== host.id && key !== undefined;
  if (again) stopRunning();
  if (moved) copyHostStore(place.id, host.id, key);

  try {
    await savedHosts.save(host);
  } catch (cause) {
    if (moved) wipeHostStore(host.id, key);
    if (again && running === undefined) follow();
    throw cause;
  }
  if (moved) wipeHostStore(place.id, key);
}

/** Saves the Nyte that answers at a saved host's address, which already knows this phone, in that host's place. */
export async function adoptAnsweringServer(host: SavedHost): Promise<void> {
  const server = connect(controlDial(host.address)());
  try {
    const said = await server.call("server.version", {});
    await savePairedHost({ id: said.id, name: said.name, address: host.address });
  } finally {
    server.close();
  }
}

export function switchHost(host: SavedHost): Promise<void> {
  return savedHosts.select(host.id);
}

export function activeHostId(): string | undefined {
  const saved = savedHosts.getSnapshot();
  return saved.kind === "saved" ? saved.active.id : undefined;
}

export async function forgetHost(host: SavedHost): Promise<void> {
  if (storeKey === undefined) throw new Error("Saved connections aren’t available.");
  await savedHosts.remove(host.id);
  wipeHostStore(host.id, storeKey);
}

export function lastSeen(store: HostStore): number | undefined {
  const text = store.records.getString(SEEN_KEY);
  return text === undefined ? undefined : Number(text);
}

function follow(): void {
  if (storeKey === undefined) return;
  const key = storeKey;
  const hosts = savedHosts.getSnapshot();
  if (hosts.kind === "loading") return;
  if (hosts.kind === "unavailable") return restoreFailed();

  if (hosts.kind !== "saved") {
    tailnet.settle(() => false);
    tailnet.forgetLaunch();
    stopRunning();
    publish({ kind: "pairing", notice: hosts.kind === "none" ? undefined : UNREADABLE_NOTICE });
    return;
  }

  let runtime: HostRuntime;
  try {
    tailnet.settle(() =>
      hosts.hosts.some((host) => lastSeen(openHostStore(host.id, key)) !== undefined),
    );
    runtime = runtimeFor(hosts.active, key);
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
  const dial = controlDial(host.address);
  const heardDial: Dial = (serve) => {
    const socket = dial(serve);
    socket.addEventListener("message", () => {
      presentation.heard();
      recoveries.mark("heard");
    });

    return socket;
  };
  const connection = open(heardDial, {
    server: host.id,
    ready: dialReady(tailnet, host.address),
    outbox: store.outbox,
    upload: attachmentUpload({
      host: host.id,
      remember: (uri, cacheKey, name, size) => nyteNative.rememberUpload(uri, cacheKey, name, size),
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

  connection.state.subscribe(() => {
    if (connection.state.get().kind === "open") recoveries.mark("open");
  });
  presentation.subscribe(() => {
    const { status } = presentation.get();
    if (statusShown(status)) recoveries.showed(statusCopy(status, host.name).label);
  });

  const following = new AbortController();
  void followSavedHost(connection, host.id, following.signal).catch(() => undefined);

  opened += 1;
  running = {
    runtime: {
      host,
      connection,
      store,
      presentation,
      forwards: hostForwards(host.address, connection),
      epoch: opened,
    },
    route,
    following,
  };
  return running.runtime;
}

async function followSavedHost(
  connection: Connection,
  id: string,
  signal: AbortSignal,
): Promise<void> {
  for await (const said of connection.watch("server.watch", {}, { signal })) {
    recoveries.mark("feed");
    await savedHosts.follow(id, said).catch(() => undefined);
  }
}

function stopRunning(): void {
  running?.following.abort();
  running?.runtime.presentation.close();
  running?.runtime.forwards.close();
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
};

if (network.foreground()) {
  recoveries.begin("launch", 0);
  markNode();
}

// WARNING: starting this from an effect draws an empty screen before the saved host's.
void retryHostRestore();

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

export function useConnection(): Connection {
  return useHost().connection;
}

export function useActiveHost(): ActiveHostState {
  return useSyncExternalStore(activeHost.subscribe, activeHost.getSnapshot);
}

export function useHostPresentation<T>(select: (shown: HostPresentation) => T): T {
  const { presentation } = useHost();

  return useSyncExternalStore(presentation.subscribe, () => select(presentation.get()));
}

export function useHostLive(): boolean {
  return useHostPresentation(selectLive);
}

export function useHostUnavailable(): string | undefined {
  const name = useHost().host.name;

  return useHostPresentation((shown) => hostUnavailableReason(shown.status, name));
}

const SYNCING: HostStatus = { kind: "syncing" };

export function useHostStatus(fresh = true): {
  readonly status: HostStatus;
  readonly copy: StatusCopy;
} {
  const name = useHost().host.name;
  const shown = useHostPresentation((presented) => presented.status);
  const status = shown.kind === "live" && !fresh ? SYNCING : shown;

  return { status, copy: statusCopy(status, name) };
}
