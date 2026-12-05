import { connectKnown } from "@nyte-ai/sdk/client";
import type { HostClient } from "@nyte-ai/sdk/client";
import Constants from "expo-constants";
import { deleteItemAsync, getItemAsync, setItemAsync } from "expo-secure-store";
import { returnRefused } from "../answers/send-answer.ts";
import { forgetReplayedStarts } from "../composer/start-journal.ts";
import { deleteLegacyStores, openHostStore, wipeHostStore } from "../store/host-store.ts";
import type { HostStore } from "../store/host-store.ts";
import { loadStoreKey } from "../store/store-key.ts";
import type { SavedHost } from "./connection.ts";
import { createSavedHostStore } from "./connection-store.ts";
import { network } from "./network.ts";
import { hostSocket, tailnet } from "./tailnet.ts";
import type { TailnetRoute } from "./tailnet-gate.ts";

const HOSTS_ITEM = "nyte.host";

/** The app as it introduces itself to a host. */
export const APP_CLIENT = {
  kind: "app",
  name: Constants.deviceName ?? "Nyte iOS",
  version: Constants.expoConfig?.version ?? "0.0.0",
} as const;

export const savedHosts = createSavedHostStore({
  read: () => getItemAsync(HOSTS_ITEM),
  write: (text) => setItemAsync(HOSTS_ITEM, text),
  remove: () => deleteItemAsync(HOSTS_ITEM),
});

/** The active saved host's client and store. Both exist from launch, whether or not the host answers. */
export interface HostRuntime {
  readonly host: SavedHost;
  readonly client: HostClient;
  readonly store: HostStore;
  /** When the client started dialling. */
  readonly startedAt: number;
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

const UNREADABLE_NOTICE = "Connect your Mac again to restore access.";

const listeners = new Set<() => void>();

let storeKey: StoreKey = { kind: "loading" };

let storeKeyLoad: Promise<string> | undefined;

let state: ActiveHostState = { kind: "loading" };

let running:
  | {
      readonly runtime: HostRuntime;
      readonly route: TailnetRoute | undefined;
      readonly stop: () => void;
    }
  | undefined;

let loaded = false;

export const activeHost = {
  getSnapshot: (): ActiveHostState => state,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);

    return () => listeners.delete(listener);
  },
  /** Reads the saved hosts and the store key once, and deletes what older builds stored in plain text. */
  load: (): void => {
    if (loaded) return;
    loaded = true;
    deleteLegacyStores();
    void savedHosts.load();
    void ensureStoreKey().catch(() => undefined);
  },
};

savedHosts.subscribe(follow);

network.onWake(() => running?.runtime.client.retry());

let tailnetSeen = tailnet.snapshot();

tailnet.subscribe(() => {
  const previous = tailnetSeen;
  tailnetSeen = tailnet.snapshot();

  if (previous.route !== undefined && previous.route !== tailnetSeen.route) {
    follow();

    return;
  }

  if (tailnetSeen.status.state === "running" && previous.status.state !== "running") {
    running?.runtime.client.retry();
  }
});

export function switchHost(host: SavedHost): Promise<void> {
  return savedHosts.select(host);
}

/** Removes the host from the Keychain, then wipes everything this iPhone kept for it. */
export async function forgetHost(host: SavedHost): Promise<void> {
  const key = await ensureStoreKey();
  await savedHosts.remove(host);
  wipeHostStore(host.id, key);
}

/** Wipes what this iPhone kept for hosts a pairing replaced. */
export async function wipeDisplaced(hosts: readonly SavedHost[]): Promise<void> {
  if (hosts.length === 0) return;
  const key = await ensureStoreKey();

  for (const host of hosts) wipeHostStore(host.id, key);
}

/** The key the host stores are encrypted with, read from the Keychain once. A failed read is tried again on the next call. */
export function ensureStoreKey(): Promise<string> {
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

  tailnet.settle(hosts.kind !== "none");

  if (hosts.kind !== "saved" || storeKey.kind === "failed") {
    stopRunning();
    publish({ kind: "pairing", notice: hosts.kind === "none" ? undefined : UNREADABLE_NOTICE });

    return;
  }

  publish({ kind: "ready", runtime: runtimeFor(hosts.active, storeKey.key), hosts: hosts.hosts });
}

function runtimeFor(host: SavedHost, key: string): HostRuntime {
  const current = running;
  const dialed = current?.runtime.host;
  const route = tailnet.snapshot().route;

  if (
    current !== undefined &&
    current.route === route &&
    dialed?.id === host.id &&
    dialed.url === host.url &&
    dialed.hostId === host.hostId
  ) {
    if (current.runtime.host === host) return current.runtime;
    const renamed = { ...current.runtime, host };
    running = { ...current, runtime: renamed };

    return renamed;
  }

  stopRunning();

  const store =
    current?.runtime.host.id === host.id ? current.runtime.store : openHostStore(host.id, key);

  const client = connectKnown({
    url: host.url,
    host: host.hostId,
    client: APP_CLIENT,
    transport: { socket: hostSocket },
    journal: store.journal,
  });

  const runtime = { host, client, store, startedAt: Date.now() };
  running = { runtime, route, stop: watchRuntime(runtime) };

  return runtime;
}

function watchRuntime({ client, store }: HostRuntime): () => void {
  const giveBack = (): void => {
    const send = client.refused.snapshot()[0];

    if (send === undefined) return;
    returnRefused(store.records, send);
    client.refused.take(send.id);
  };

  const opened = (): void => {
    if (client.link.snapshot().kind === "open") forgetReplayedStarts(store.records);
  };

  giveBack();
  const stops = [client.refused.subscribe(giveBack), client.link.subscribe(opened)];

  return () => {
    for (const stop of stops) stop();
  };
}

function stopRunning(): void {
  if (running === undefined) return;
  running.stop();
  void running.runtime.client.close();
  running = undefined;
}

function publish(next: ActiveHostState): void {
  state = next;

  for (const listener of listeners) listener();
}
