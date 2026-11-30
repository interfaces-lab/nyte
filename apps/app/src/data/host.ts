import { useSyncExternalStore } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import type { ClientRow } from "@nyte-ai/schema";
import type { LinkState, TailscaleView } from "@nyte-ai/sdk/client";
import { installedLive } from "./connection.ts";
import { keys, queryClient } from "./query-client.ts";
import type { HostProcess, HostState, UpdateState } from "../contract/bridge.ts";
import { nyte } from "../contract/nyte.ts";

const OPENING_HOST_STATE: HostState = { workspace: undefined };

export function useHostState() {
  const { data } = useQuery<HostState>({
    queryKey: keys.host,
    queryFn: skipToken,
  });

  return { data: data ?? OPENING_HOST_STATE };
}

export function useUpdateState() {
  return useQuery({
    queryKey: keys.updates,
    queryFn: async (): Promise<UpdateState> => nyte.host.updates?.state() ?? { kind: "idle" },
  });
}

const hostProcessQuery = {
  queryKey: keys.hostProcess,
  queryFn: async (): Promise<HostProcess> =>
    (await nyte.host.hostProcess?.state()) ?? { kind: "offline" },
  staleTime: Infinity,
};

export function useHostProcess() {
  return useQuery(hostProcessQuery);
}

export function setUpdateStateForDemo(state: UpdateState): void {
  queryClient.setQueryData(keys.updates, state);
}

export function useServerState() {
  return useQuery({
    queryKey: keys.server,
    queryFn: () => nyte.host.server.state(),
  });
}

const link = installedLive((current) => current.link);

export function useHostLink(): LinkState | undefined {
  return useSyncExternalStore(link.subscribe, link.read, link.read);
}

const tailscale = installedLive(
  (current) => current.tailscale.open(),
  (store) => store.close(),
);

const clients = installedLive(
  (current) => current.clients.open(),
  (store) => store.close(),
);

export function useClientRows(): ReadonlyMap<string, ClientRow> | undefined {
  return useSyncExternalStore(clients.subscribe, clients.read, clients.read);
}

export function useTailscale(): TailscaleView | undefined {
  return useSyncExternalStore(tailscale.subscribe, tailscale.read, tailscale.read);
}
