import { createHash } from "node:crypto";
import { join } from "node:path";
import WebSocket from "ws";
import { followServer, open, parsePairingLink } from "@nyte-ai/sdk/connect";
import type { Connection, PairOutcome, SavedHost } from "@nyte-ai/sdk/connect";
import { joinHost, socketUrl } from "@nyte-ai/sdk/connect/node";
import type { HostStore } from "@nyte-ai/sdk/connect/node";
import { errorMessage } from "../../shared/error-message.ts";
import type { PairingEnd, PairingStep, ShellHost } from "../../shared/hosts-contract.ts";
import { startLocalProxy } from "../local-proxy.ts";
import type { LocalProxyHandle, Renderers } from "../local-proxy.ts";

/** A server this app reaches: its API over the connection, its pages and files over the proxy. */
export interface ServerRoute {
  readonly connection: Connection;
  readonly proxy: Pick<LocalProxyHandle, "origin" | "token" | "customToken">;
}

export interface HostRoute extends ServerRoute {
  readonly host: () => ShellHost;
}

export interface Hosts {
  list(): readonly ShellHost[];
  /** Starts the host's proxy and connection the first time. Every host has an origin of its own. */
  route(id: string): Promise<HostRoute>;
  /** The host whose origin a page has, among those started. */
  at(origin: string | undefined): HostRoute | undefined;
  proxies(): readonly LocalProxyHandle[];
  pair(link: string, step: (step: PairingStep) => void, signal: AbortSignal): Promise<PairingEnd>;
  /** Forgets the host and answers with the origin its windows had, if it was started. */
  remove(id: string): Promise<string | undefined>;
  stop(): void;
}

export interface HostsOptions {
  readonly store: HostStore;
  /** Holds each host's port, so its windows find what they kept in localStorage again. */
  readonly portFolder: string;
  readonly renderers: Renderers;
  readonly changed: (hosts: readonly ShellHost[]) => void;
}

interface Started extends HostRoute {
  readonly proxy: LocalProxyHandle;
  readonly following: AbortController;
}

const shown = ({ id, name }: SavedHost): ShellHost => ({ id, name });

function pairingFailure(outcome: PairOutcome, name: string): PairingEnd {
  switch (outcome.kind) {
    case "cancelled":
    case "paired":
      return { kind: "cancelled" };
    case "rejected":
      return {
        kind: "failed",
        message: `${name} declined. Copy a new link there to try again.`,
      };
    case "closed":
      return {
        kind: "failed",
        message: `The link expired or was already used. Copy a new one on ${name}.`,
      };
    case "denied":
      return { kind: "failed", message: outcome.message };
    case "unreachable":
      return {
        kind: "failed",
        message: `Couldn't reach ${name}. Check that it's awake and serving over Tailscale, and that this computer is on the same tailnet.`,
      };
    default: {
      const exhaustive: never = outcome;

      return exhaustive;
    }
  }
}

/** Keeps one connection and one frontend proxy per open host. */
export function startHosts({ store, portFolder, renderers, changed }: HostsOptions): Hosts {
  const started = new Map<string, Promise<Started>>();
  const running = new Map<string, Started>();

  const list = (): readonly ShellHost[] => store.load().map(shown);

  const start = async (saved: SavedHost): Promise<Started> => {
    let host = saved;
    const file = createHash("sha256").update(saved.id).digest("hex").slice(0, 16);
    const proxy = await startLocalProxy({
      address: () => host.address,
      renderers,
      portFile: join(portFolder, file),
    });
    const route: Started = {
      proxy,
      host: () => shown(host),
      connection: open(() =>
        new WebSocket(socketUrl(host.address, "/api/control")).on("error", () => undefined),
      ),
      following: new AbortController(),
    };

    running.set(saved.id, route);
    void (async () => {
      const { signal } = route.following;

      for await (const said of route.connection.watch("server.watch", {}, { signal })) {
        const next = followServer(host, said);

        if (next === host) continue;
        host = next;
        store.save(next);
        changed(list());
      }
    })().catch(() => undefined);

    return route;
  };

  const stop = (route: Started): void => {
    route.following.abort();
    route.connection.close();
    void route.proxy.close();
  };

  return {
    list,
    route(id) {
      const known = started.get(id);

      if (known !== undefined) return known;
      const saved = store.load().find((host) => host.id === id);

      if (saved === undefined) {
        return Promise.reject(new Error("This computer isn't paired with that host anymore."));
      }
      const starting = start(saved);

      started.set(id, starting);
      starting.catch(() => started.delete(id));

      return starting;
    },
    at: (origin) => [...running.values()].find(({ proxy }) => proxy.origin === origin),
    proxies: () => [...running.values()].map(({ proxy }) => proxy),
    async pair(text, step, signal) {
      let link;

      try {
        link = parsePairingLink(text);
      } catch (cause) {
        return { kind: "failed", message: errorMessage(cause) };
      }
      const { host } = link;

      step({ kind: "asking", host: host.name });
      const outcome = await joinHost(
        link,
        store,
        (code) => step({ kind: "code", host: host.name, code }),
        signal,
      );

      if (outcome.kind !== "paired") return pairingFailure(outcome, host.name);
      changed(list());

      return { kind: "paired", host: shown(host) };
    },
    async remove(id) {
      const route = await started.get(id)?.catch(() => undefined);

      store.remove(id);
      started.delete(id);
      running.delete(id);
      if (route !== undefined) stop(route);
      changed(list());

      return route?.proxy.origin;
    },
    stop() {
      for (const route of running.values()) stop(route);
      running.clear();
      started.clear();
    },
  };
}
