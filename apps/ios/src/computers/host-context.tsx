import { createContext, use, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import Constants from "expo-constants";
import { deleteItemAsync, getItemAsync, setItemAsync } from "expo-secure-store";
import { open, webSocketDial } from "@nyte-ai/sdk/connect";
import type { Connection, Dial } from "@nyte-ai/sdk/connect";
import { useConnectionState } from "@nyte-ai/sdk/react";
import { attachmentUpload } from "../media/attachment-upload.ts";
import { discardAttachment } from "../media/files-picker.ts";
import { deleteLegacyStores, openHostStore, wipeHostStore } from "../store/host-store.ts";
import type { HostStore } from "../store/host-store.ts";
import { loadStoreKey } from "../store/store-key.ts";
import { useClockValue } from "../ui/second-clock.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { controlUrl } from "./connection.ts";
import type { SavedHost } from "./connection.ts";
import { createSavedHostStore } from "./connection-store.ts";
import { hostUpload, serverUrl } from "./host-http.ts";
import { hostStatus, statusCopy, STATUS_GRACE_MS, UNREACHABLE_MS } from "./host-status.ts";
import type { HostStatus, StatusCopy } from "./host-status.ts";
import { network, useReachability } from "./network.ts";
import { hostSocket, tailnet, useTailnet } from "./tailnet.ts";
import { tailnetGate } from "./tailnet-gate.ts";

/** The name this iPhone asks to pair under, as the Mac lists it. */
export const DEVICE_NAME = Constants.deviceName ?? "iPhone";

/** The active host's connection and store. Both exist from launch, whether or not the host answers. */
export interface HostRuntime {
  readonly host: SavedHost;
  /** The app's one connection to the server, for every call, watch and send. */
  readonly connection: Connection;
  readonly store: HostStore;
  /** When the connection started dialling, or last lost the server. */
  readonly since: () => number;
  /** Counts the connections opened since launch, so a tree keyed by it starts over on a new one. */
  readonly epoch: number;
}

/** What the root gate draws: nothing while the Keychain loads, pairing with no host, else the app. */
export type ActiveHostState =
  | { readonly kind: "loading" }
  | { readonly kind: "pairing"; readonly notice: string | undefined }
  | { readonly kind: "ready"; readonly runtime: HostRuntime; readonly hosts: readonly SavedHost[] };

type StoreKey =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly key: string }
  | { readonly kind: "failed" };

const UNREADABLE_NOTICE = "Pair with your Mac again to restore access.";
const SEEN_KEY = "seen";

const savedHosts = createSavedHostStore({
  read: () => getItemAsync("nyte.host"),
  write: (text) => setItemAsync("nyte.host", text),
  remove: () => deleteItemAsync("nyte.host"),
});

const listeners = new Set<() => void>();
let state: ActiveHostState = { kind: "loading" };
let storeKey: StoreKey = { kind: "loading" };
let storeKeyLoad: Promise<string> | undefined;
let running: { readonly runtime: HostRuntime; readonly route: string | undefined } | undefined;
let loaded = false;
let opened = 0;
let route = tailnet.snapshot().route;
let tailnetRunning = tailnet.snapshot().status.state === "running";

savedHosts.subscribe(follow);
network.onWake(() => running?.runtime.connection.wake());
tailnet.subscribe(() => {
  const now = tailnet.snapshot();
  const wasRunning = tailnetRunning;
  tailnetRunning = now.status.state === "running";

  if (route !== now.route) {
    route = now.route;
    follow();
  } else if (tailnetRunning && !wasRunning) {
    running?.runtime.connection.wake();
  }
});

/** A {@link Dial} to the control socket at `address`, through the route this iPhone uses. */
export function controlDial(address: string): Dial {
  return webSocketDial(controlUrl(address), { create: (url) => hostSocket(url) });
}

/**
 * Saves a host that just paired and makes it active, on a new connection: one refused before
 * pairing again stays refused. Rejects when the Keychain does.
 */
export async function savePairedHost(host: SavedHost): Promise<void> {
  await ensureStoreKey();
  if (running?.runtime.host.id === host.id) stopRunning();
  await savedHosts.save(host);
}

export function switchHost(host: SavedHost): Promise<void> {
  return savedHosts.select(host.id);
}

export function renameHost(host: SavedHost, name: string): Promise<void> {
  return savedHosts.rename(host.id, name);
}

/** The id of the host the app shows now, if any. */
export function activeHostId(): string | undefined {
  const saved = savedHosts.getSnapshot();
  return saved.kind === "saved" ? saved.active.id : undefined;
}

/** Removes the host from the Keychain, then wipes everything this iPhone kept for it. */
export async function forgetHost(host: SavedHost): Promise<void> {
  const key = await ensureStoreKey();
  await savedHosts.remove(host.id);
  wipeHostStore(host.id, key);
}

/** When this iPhone last had the server's answer, by its own clock. */
export function lastSeen(store: HostStore): number | undefined {
  const text = store.records.getString(SEEN_KEY);
  return text === undefined ? undefined : Number(text);
}

function ensureStoreKey(): Promise<string> {
  storeKeyLoad ??= loadStoreKey().then(
    (key) => {
      storeKey = { kind: "ready", key };
      follow();
      return key;
    },
    (cause: unknown) => {
      storeKey = { kind: "failed" };
      storeKeyLoad = undefined;
      follow();
      throw cause;
    },
  );

  return storeKeyLoad;
}

function follow(): void {
  const hosts = savedHosts.getSnapshot();

  if (hosts.kind === "loading" || storeKey.kind === "loading") {
    publish({ kind: "loading" });
    return;
  }

  tailnet.settle(hosts.kind === "saved");

  if (hosts.kind !== "saved" || storeKey.kind === "failed") {
    stopRunning();
    publish({ kind: "pairing", notice: hosts.kind === "none" ? undefined : UNREADABLE_NOTICE });
    return;
  }

  publish({ kind: "ready", runtime: runtimeFor(hosts.active, storeKey.key), hosts: hosts.hosts });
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
    outbox: store.outbox,
    upload: attachmentUpload({
      url: (path) => serverUrl(host.address, path),
      put: hostUpload,
      discard: discardAttachment,
    }),
  });
  let since = Date.now();
  let wasOpen = false;

  connection.state.subscribe(() => {
    const isOpen = connection.state.get().kind === "open";
    if (isOpen !== wasOpen) {
      since = Date.now();
      store.records.set(SEEN_KEY, String(since));
    }
    wasOpen = isOpen;
  });

  opened += 1;
  running = { runtime: { host, connection, store, since: () => since, epoch: opened }, route };
  return running.runtime;
}

function stopRunning(): void {
  running?.runtime.connection.close();
  running = undefined;
}

function publish(next: ActiveHostState): void {
  state = next;
  for (const listener of listeners) listener();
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
    void savedHosts.load();
    void ensureStoreKey().catch(() => undefined);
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

/**
 * The active host's status and its words, the one source every connection indicator reads.
 * `fresh` says whether what the screen shows is current; a surface that shows no host data leaves
 * it true. The words keep time while they depend on it.
 */
export function useHostStatus(fresh = true): {
  readonly status: HostStatus;
  readonly copy: StatusCopy;
} {
  const { connection, host, since } = useHost();
  const connectionState = useConnectionState(connection);
  const path = useReachability();
  const route = useTailnet();
  const gate = tailnetGate(route.route ?? "builtIn", route.status, host.address);
  const status = hostStatus({ state: connectionState, path, fresh, since: since(), tailnet: gate });
  const timed = status.kind === "connecting" || status.kind === "away";
  const now = useClockValue(timed, (time) => {
    if (!timed) return 0;
    const elapsed = time - status.since;
    if (status.kind === "away" && elapsed >= UNREACHABLE_MS) return status.since + UNREACHABLE_MS;
    return elapsed >= STATUS_GRACE_MS ? status.since + STATUS_GRACE_MS : status.since;
  });

  return { status, copy: statusCopy(status, host.name, now) };
}
