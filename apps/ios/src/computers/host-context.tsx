import { createContext, use, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { AppState } from "react-native";
import type { ClientConnection } from "@nyte-ai/sdk/client";
import type { Connection } from "./connection.ts";
import type { ConnectFailure } from "./connect-copy.ts";
import { connectionStore, hostVerifier } from "./host.ts";
import { useLink } from "./live.ts";
import { chatDrafts } from "../composer/draft-store.ts";
import { returnRefused } from "../answers/send-answer.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";

interface HostTarget {
  connection: Connection;
  client: ClientConnection;
  scope: string;
  key: string;
}

export interface HostRecovery {
  readonly connection: Connection;
  readonly failure: Exclude<ConnectFailure, { kind: "cancelled" }>;
  readonly retry: () => void;
  readonly disconnect: () => Promise<void>;
  readonly others: readonly Connection[];
  readonly switchTo: (host: Connection) => Promise<void>;
}

type HostConnectionState =
  | { kind: "loading" }
  | { kind: "setup"; notice?: string }
  | { kind: "recovery"; recovery: HostRecovery }
  | ({ kind: "connected" } & HostTarget);

export interface HostSession {
  readonly client: ClientConnection;
  readonly connection: Connection;
  readonly hosts: readonly Connection[];
  readonly scope: string;
  readonly disconnect: () => Promise<void>;
  readonly switchTo: (host: Connection) => Promise<void>;
}

export type ConnectedHost = HostSession & { readonly newerHost: boolean };

const HostContext = createContext<ConnectedHost | undefined>(undefined);

export function useHost(): ConnectedHost {
  const host = use(HostContext);

  if (host === undefined) throw new Error("The host connection is not available.");

  return host;
}

export function HostProvider({ session, children }: { session: HostSession; children: ReactNode }) {
  const link = useLink(session.client);
  useMountEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") session.client.retry();
    });

    return () => subscription.remove();
  });
  useMountEffect(() => {
    const refused = session.client.refused;

    const giveBack = (): void => {
      let send = refused.snapshot()[0];

      while (send !== undefined) {
        returnRefused(chatDrafts, session.scope, [send]);
        refused.take(send.id);
        send = refused.snapshot()[0];
      }
    };

    giveBack();

    return refused.subscribe(giveBack);
  });

  const newerHost = link.kind === "open" && link.match.kind === "host-newer";

  return <HostContext.Provider value={{ ...session, newerHost }}>{children}</HostContext.Provider>;
}

export function useHostConnection() {
  const snapshot = useSyncExternalStore(connectionStore.subscribe, connectionStore.getSnapshot);
  const check = useSyncExternalStore(hostVerifier.subscribe, hostVerifier.getSnapshot);
  useMountEffect(() => {
    void connectionStore.load();
  });

  const saved = snapshot.kind === "saved" ? snapshot.saved : undefined;
  const hosts = snapshot.kind === "saved" ? snapshot.hosts : [];
  const current = check.kind !== "idle" && check.saved === saved ? check : undefined;

  const target: HostTarget | undefined =
    saved === undefined || current?.kind !== "verified"
      ? undefined
      : {
          connection: saved,
          client: current.host.connection,
          scope: current.host.scope,
          key: current.host.key,
        };

  async function disconnect() {
    if (saved !== undefined) await connectionStore.remove(saved);
  }

  const host: HostConnectionState =
    snapshot.kind === "loading"
      ? { kind: "loading" }
      : snapshot.kind === "unknown"
        ? { kind: "setup", notice: "Connect your Mac again to restore access." }
        : saved === undefined
          ? { kind: "setup" }
          : target !== undefined
            ? { kind: "connected", ...target }
            : current?.kind === "failed"
              ? {
                  kind: "recovery",
                  recovery: {
                    connection: saved,
                    failure: current.failure,
                    retry: hostVerifier.retry,
                    disconnect,
                    others: hosts.filter((other) => other !== saved),
                    switchTo: connectionStore.select,
                  },
                }
              : { kind: "loading" };

  return { host, hosts, disconnect, switchTo: connectionStore.select };
}
