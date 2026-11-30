import { SdkError } from "@nyte-ai/sdk";
import { connect } from "@nyte-ai/sdk/client";
import type { ClientConnection } from "@nyte-ai/sdk/client";
import Constants from "expo-constants";
import { fetch } from "expo/fetch";
import { deleteItemAsync, getItemAsync, setItemAsync } from "expo-secure-store";
import { displayAddress } from "./connection.ts";
import type { Connection } from "./connection.ts";
import { classifyConnectFailure } from "./connect-copy.ts";
import type { ConnectFailure } from "./connect-copy.ts";
import { createConnectionStore } from "./connection-store.ts";
import { nativeSocket } from "./live.ts";

const STORAGE_KEY = "nyte.host";

const RESUME_TIMEOUT_MS = 10_000;

const TAILNET_REFUSED = 403;

const UPGRADE_REQUIRED = 426;

export const connectionStore = createConnectionStore({
  read: () => getItemAsync(STORAGE_KEY),
  write: (text) => setItemAsync(STORAGE_KEY, text),
  remove: () => deleteItemAsync(STORAGE_KEY),
});

interface VerifiedHost {
  readonly connection: ClientConnection;
  readonly saved: Connection;
  readonly scope: string;
  readonly key: string;
}

type HostVerification = { readonly kind: "verified"; readonly host: VerifiedHost } | ConnectFailure;

const verified = new WeakMap<Connection, VerifiedHost>();

let adoptions = 0;

async function verifyHost(input: {
  readonly saved: Connection;
  readonly signal: AbortSignal;
}): Promise<HostVerification> {
  const { saved, signal } = input;
  const address = displayAddress(saved);

  if (signal.aborted) return { kind: "cancelled" };
  let connection: ClientConnection;

  const connecting = connect({
    url: saved.url,
    client: {
      kind: "app",
      name: Constants.deviceName ?? "Nyte iOS",
      version: Constants.expoConfig?.version ?? "0.0.0",
    },
    transport: { socket: nativeSocket },
  });

  const abandoned = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });

  try {
    connection = await Promise.race([connecting, abandoned]);
  } catch (cause) {
    if (signal.aborted) {
      void connecting.then((late) => late.close()).catch(() => undefined);

      return { kind: "cancelled" };
    }

    if (cause instanceof SdkError && cause.code === "unavailable") {
      return unavailable(saved.url, address, signal);
    }

    if (cause instanceof SdkError) return classifyConnectFailure(cause, address);

    return { kind: "unexpected", detail: cause instanceof Error ? cause.message : String(cause) };
  }

  if (signal.aborted) {
    void connection.close();

    return { kind: "cancelled" };
  }

  adoptions += 1;

  const host: VerifiedHost = {
    connection,
    saved,
    scope: JSON.stringify(["host", connection.hostId]),
    key: String(adoptions),
  };

  verified.set(host.saved, host);

  return { kind: "verified", host };
}

async function unavailable(
  url: string,
  address: string,
  signal: AbortSignal,
): Promise<ConnectFailure> {
  const answer = await fetch(`${url}/api/control`, { signal }).catch(() => null);

  if (signal.aborted) return { kind: "cancelled" };

  if (answer === null) return { kind: "silent", address };

  if (answer.status === TAILNET_REFUSED) return { kind: "refused" };

  return answer.status === UPGRADE_REQUIRED
    ? { kind: "mismatch", address }
    : { kind: "wrongServer", address };
}

export type ConnectResult = { readonly kind: "connected" } | ConnectFailure;

export async function connectHost(input: {
  readonly connection: Connection;
  readonly signal: AbortSignal;
  readonly replacing?: Connection;
}): Promise<ConnectResult> {
  const { signal } = input;
  const result = await verifyHost({ saved: input.connection, signal });

  if (result.kind !== "verified") return result;
  const next = result.host.saved;
  const saved = await connectionStore.save(next, signal, input.replacing);

  if (saved.kind !== "saved") closeHost(result.host);

  if (saved.kind === "failed") return { kind: "notSaved" };

  if (saved.kind === "cancelled") return { kind: "cancelled" };

  return { kind: "connected" };
}

type HostCheck =
  | { readonly kind: "idle" }
  | { readonly kind: "verifying"; readonly saved: Connection }
  | { readonly kind: "verified"; readonly saved: Connection; readonly host: VerifiedHost }
  | {
      readonly kind: "failed";
      readonly saved: Connection;
      readonly failure: Exclude<ConnectFailure, { kind: "cancelled" }>;
    };

function createHostVerifier() {
  let check: HostCheck = { kind: "idle" };
  let running: AbortController | undefined;
  const listeners = new Set<() => void>();

  const publish = (next: HostCheck) => {
    if (
      check.kind === "verified" &&
      (next.kind !== "verified" || next.host.connection !== check.host.connection)
    ) {
      closeHost(check.host);
    }
    check = next;

    for (const listener of listeners) listener();
  };

  const start = (saved: Connection) => {
    running?.abort();
    running = undefined;
    const cached = verified.get(saved);

    if (cached !== undefined) {
      publish({ kind: "verified", saved, host: cached });

      return;
    }

    const controller = new AbortController();
    running = controller;
    const timer = setTimeout(() => controller.abort(), RESUME_TIMEOUT_MS);
    publish({ kind: "verifying", saved });

    void verifyHost({ saved, signal: controller.signal })
      .catch((cause: unknown) => ({
        kind: "unexpected" as const,
        detail: cause instanceof Error ? cause.message : String(cause),
      }))
      .then((result) => {
        clearTimeout(timer);

        if (running !== controller) {
          if (result.kind === "verified") closeHost(result.host);

          return;
        }

        running = undefined;
        const timedOut = controller.signal.aborted || result.kind === "cancelled";

        if (timedOut && result.kind === "verified") closeHost(result.host);
        publish(
          timedOut
            ? {
                kind: "failed",
                saved,
                failure: { kind: "silent", address: displayAddress(saved) },
              }
            : result.kind === "verified"
              ? { kind: "verified", saved, host: result.host }
              : { kind: "failed", saved, failure: result },
        );
      });
  };

  const sync = () => {
    const snapshot = connectionStore.getSnapshot();
    const saved = snapshot.kind === "saved" ? snapshot.saved : undefined;

    if (check.kind !== "idle" && check.saved === saved) return;

    if (saved !== undefined) {
      start(saved);

      return;
    }

    running?.abort();
    running = undefined;

    if (check.kind !== "idle") publish({ kind: "idle" });
  };

  connectionStore.subscribe(sync);

  return {
    getSnapshot: () => check,
    subscribe: (listener: () => void) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    retry: () => {
      if (check.kind === "failed") start(check.saved);
    },
  };
}

export const hostVerifier = createHostVerifier();

function closeHost(host: VerifiedHost): void {
  if (verified.get(host.saved) === host) verified.delete(host.saved);
  void host.connection.close();
}
