import { MEDIA_PATH } from "@nyte-ai/schema";
import { SdkError } from "@nyte-ai/sdk";
import type { Capability } from "@nyte-ai/sdk";
import { connect } from "@nyte-ai/sdk/client";
import type {
  ClientConnection,
  ClientConnectOptions,
  Live,
  OpenWireSocket,
} from "@nyte-ai/sdk/client";
import type { HostEndpoint } from "../contract/connection.ts";
import { nyte } from "../contract/nyte.ts";
import type { StoreSource } from "./derived-store.ts";
import { queryClient, readsHost } from "./query-client.ts";

let installed: ClientConnection | undefined;

let label: string | null = null;

let installedMedia: string | undefined;

const first = Promise.withResolvers<ClientConnection>();

const installs = new Set<(replaced: boolean, sameHost: boolean) => void>();

export async function connectHost(
  endpoint: HostEndpoint,
  options: Pick<ClientConnectOptions, "wait" | "away"> & { readonly socket?: OpenWireSocket } = {},
): Promise<ClientConnection> {
  const connection = await connect({
    url: endpoint.url,
    client: { kind: "app", name: label ?? nyte.machineName ?? "Nyte", version: endpoint.version },
    transport: {
      socket: options.socket,
    },
    wait: options.wait,
    away: options.away,
  });

  installedMedia = endpoint.mediaOrigin;
  installConnection(connection);

  return connection;
}

export function labelClient(next: string | null): void {
  label = next;
}

export async function mediaUrl(path: string): Promise<string> {
  await connected();

  if (installedMedia === undefined) {
    throw new SdkError("not_supported", "This connection streams no files.");
  }

  return `${installedMedia}${MEDIA_PATH}/${encodeURIComponent(path)}`;
}

export function installConnection(connection: ClientConnection): void {
  const replaced = installed;
  installed = connection;
  first.resolve(connection);
  const sameHost = replaced?.hostId === connection.hostId;

  if (replaced !== undefined && !sameHost) void queryClient.resetQueries({ predicate: readsHost });

  for (const listener of installs) listener(replaced !== undefined, sameHost);

  if (replaced !== connection) void replaced?.close();
}

export function connected(): Promise<ClientConnection> {
  return installed === undefined ? first.promise : Promise.resolve(installed);
}

export function onInstall(listener: (replaced: boolean, sameHost: boolean) => void): () => void {
  installs.add(listener);

  return () => installs.delete(listener);
}

export function installedLive<S, L>(
  open: (current: ClientConnection) => Live<S> & L,
  close: (live: L) => void = () => undefined,
): StoreSource<S | undefined> {
  let opened: { readonly connection: ClientConnection; readonly live: Live<S> & L } | undefined;
  let listening = 0;

  const current = (): (Live<S> & L) | undefined => {
    if (installed === undefined) return undefined;

    if (opened?.connection !== installed) {
      if (opened !== undefined) close(opened.live);
      opened = { connection: installed, live: open(installed) };
    }

    return opened.live;
  };

  return {
    subscribe(listener) {
      listening += 1;
      let leave = current()?.subscribe(listener);

      const stop = onInstall(() => {
        leave?.();
        leave = current()?.subscribe(listener);
        listener();
      });

      return () => {
        stop();
        leave?.();
        listening -= 1;

        if (listening > 0 || opened === undefined) return;
        close(opened.live);
        opened = undefined;
      };
    },
    read: () => current()?.snapshot(),
  };
}

export function currentConnection(): ClientConnection | undefined {
  return installed;
}

export function connection(): ClientConnection {
  if (installed === undefined) throw new Error("No Nyte connection is installed");

  return installed;
}

export function available<T>(capability: Capability<T>): T {
  if (capability.kind !== "available") throw new Error(capability.reason);

  return capability.api;
}

export function hostChanged(cause: unknown): boolean {
  return cause instanceof SdkError && cause.code === "stale";
}
