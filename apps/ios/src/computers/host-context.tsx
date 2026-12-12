import { createContext, use, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import type { HostClient } from "@nyte-ai/sdk/client";
import type { HostStore } from "../store/host-store.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import type { SavedHost } from "./connection.ts";
import { activeHost } from "./host-runtime.ts";
import type { ActiveHostState, HostRuntime } from "./host-runtime.ts";
import { hostStatus, statusCopy, STATUS_GRACE_MS, UNREACHABLE_MS } from "./host-status.ts";
import type { HostStatus, StatusCopy } from "./host-status.ts";
import { useLink } from "./live.ts";
import { useReachability } from "./network.ts";
import { useClockValue } from "./second-clock.ts";
import { useTailnet } from "./tailnet.ts";
import { tailnetGate } from "./tailnet-gate.ts";

/** The active host as every screen under the gate sees it. Its client exists whether or not the host answers. */
export interface ActiveHost {
  readonly host: SavedHost;
  readonly hosts: readonly SavedHost[];
  readonly client: HostClient;
  readonly store: HostStore;
  /** When the client started dialling. */
  readonly startedAt: number;
  /** The host runs a newer Nyte than this app, so its errors may mean this app needs an update. */
  readonly newerHost: boolean;
}

const HostContext = createContext<ActiveHost | undefined>(undefined);

export function useHost(): ActiveHost {
  const host = use(HostContext);

  if (host === undefined) throw new Error("The host connection is not available.");

  return host;
}

export function HostProvider({
  runtime,
  hosts,
  children,
}: {
  runtime: HostRuntime;
  hosts: readonly SavedHost[];
  children: ReactNode;
}) {
  const link = useLink(runtime.client);
  const newerHost = link.kind === "open" && link.match.kind === "host-newer";

  return (
    <HostContext.Provider value={{ ...runtime, hosts, newerHost }}>{children}</HostContext.Provider>
  );
}

/** What the root gate draws, loading the saved hosts on first use. */
export function useActiveHost(): ActiveHostState {
  useMountEffect(() => activeHost.load());

  return useSyncExternalStore(activeHost.subscribe, activeHost.getSnapshot);
}

/**
 * The active host's status and its words, the one source every connection indicator reads.
 * `fresh` says whether what the screen shows is current; a surface that shows no host data
 * leaves it true. The words keep time while they depend on it.
 */
export function useHostStatus(fresh = true): {
  readonly status: HostStatus;
  readonly copy: StatusCopy;
} {
  const { client, host, startedAt } = useHost();
  const link = useLink(client);
  const path = useReachability();
  const route = useTailnet();
  const gate = tailnetGate(route.route ?? "builtIn", route.status, host.url);
  const status = hostStatus({ link, path, fresh, startedAt, tailnet: gate });
  const timed = status.kind === "connecting" || status.kind === "away";
  const now = useClockValue(timed, (time) => {
    if (!timed) return 0;
    const elapsed = time - status.since;
    if (status.kind === "away" && status.reason === "lost" && elapsed >= UNREACHABLE_MS) {
      return status.since + UNREACHABLE_MS;
    }
    return elapsed >= STATUS_GRACE_MS ? status.since + STATUS_GRACE_MS : status.since;
  });

  return { status, copy: statusCopy(status, host.name, now) };
}
