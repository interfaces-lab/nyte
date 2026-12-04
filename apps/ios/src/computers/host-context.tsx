import { createContext, use, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import type { ClientConnection } from "@nyte-ai/sdk/client";
import type { Connection } from "./connection.ts";
import type { ConnectFailure } from "./connect-copy.ts";
import { connectionStore, hostVerifier, transient } from "./host.ts";
import { useLink } from "./live.ts";
import { chatDrafts } from "../composer/draft-store.ts";
import { forgetInbox, hasSavedInbox } from "../inbox/inbox-cache.ts";
import { returnRefused } from "../answers/send-answer.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";

interface HostTarget {
  connection: Connection;
  client: ClientConnection;
  scope: string;
  key: string;
}

type HostFailure = Exclude<ConnectFailure, { kind: "cancelled" }>;

export interface HostRecovery {
  readonly connection: Connection;
  readonly failure: HostFailure;
  /** When the next automatic try starts; undefined while one runs, while offline, or when the failure needs the person. */
  readonly retryAt: number | undefined;
  readonly retrying: boolean;
  readonly retry: () => void;
  readonly disconnect: () => Promise<void>;
  readonly others: readonly Connection[];
  readonly switchTo: (host: Connection) => Promise<void>;
}

/** Where the first connection to a saved host stands while the Inbox shows what it saved last time. */
export type HostAttempt =
  | { readonly kind: "connecting" }
  | { readonly kind: "retrying" }
  | {
      readonly kind: "waiting";
      readonly failure: HostFailure;
      readonly retryAt: number | undefined;
    };

export interface PendingHost {
  readonly connection: Connection;
  readonly hosts: readonly Connection[];
  readonly attempt: HostAttempt;
  readonly retry: () => void;
  readonly disconnect: () => Promise<void>;
  readonly switchTo: (host: Connection) => Promise<void>;
}

type HostConnectionState =
  | { kind: "loading" }
  | { kind: "setup"; notice?: string }
  | { kind: "recovery"; recovery: HostRecovery }
  | { kind: "pending"; pending: PendingHost }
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
    if (saved === undefined) return;
    await connectionStore.remove(saved);
    forgetInbox(saved.url);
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
            : startup(
                saved,
                current?.kind === "verifying" || current?.kind === "failed" ? current : undefined,
              );

  function startup(
    connection: Connection,
    check:
      | { readonly kind: "verifying"; readonly previous: HostFailure | undefined }
      | {
          readonly kind: "failed";
          readonly failure: HostFailure;
          readonly retryAt: number | undefined;
        }
      | undefined,
  ): HostConnectionState {
    const failure = check?.kind === "failed" ? check.failure : check?.previous;
    const others = hosts.filter((other) => other !== connection);

    if (failure === undefined || (transient(failure) && hasSavedInbox(connection.url))) {
      return {
        kind: "pending",
        pending: {
          connection,
          hosts,
          attempt:
            failure === undefined
              ? { kind: "connecting" }
              : check?.kind === "failed"
                ? { kind: "waiting", failure, retryAt: check.retryAt }
                : { kind: "retrying" },
          retry: hostVerifier.retry,
          disconnect,
          switchTo: connectionStore.select,
        },
      };
    }

    return {
      kind: "recovery",
      recovery: {
        connection,
        failure,
        retryAt: check?.kind === "failed" ? check.retryAt : undefined,
        retrying: check?.kind === "verifying",
        retry: hostVerifier.retry,
        disconnect,
        others,
        switchTo: connectionStore.select,
      },
    };
  }

  return { host, hosts, disconnect, switchTo: connectionStore.select };
}
