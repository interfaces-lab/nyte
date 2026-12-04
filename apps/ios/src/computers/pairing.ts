import { SdkError } from "@nyte-ai/sdk";
import type { HostId } from "@nyte-ai/sdk";
import { connect } from "@nyte-ai/sdk/client";
import { fetch } from "expo/fetch";
import { classifyConnectFailure } from "./connect-copy.ts";
import type { ConnectFailure } from "./connect-copy.ts";
import { displayAddress } from "./connection.ts";
import type { HostAddress, SavedHost } from "./connection.ts";
import { APP_CLIENT, ensureStoreKey, savedHosts, wipeDisplaced } from "./host-runtime.ts";
import { nativeSocket } from "./live.ts";

const TAILNET_REFUSED = 403;

const UPGRADE_REQUIRED = 426;

const PAIR_TIMEOUT_MS = 10_000;

export type PairResult = { readonly kind: "paired" } | ConnectFailure;

type Verification = { readonly kind: "verified"; readonly hostId: HostId } | ConnectFailure;

/**
 * Saves `address` as the active host once the host there answers, with the id it answers as. A
 * rename at the same address saves without dialling, so it works while the host is away.
 */
export async function pairHost(input: {
  readonly address: HostAddress;
  readonly signal: AbortSignal;
  readonly replacing?: SavedHost;
}): Promise<PairResult> {
  const { address, signal, replacing } = input;

  const verified =
    replacing !== undefined && replacing.url === address.url
      ? { kind: "verified" as const, hostId: replacing.hostId }
      : await verifyHost(address, signal);

  if (verified.kind !== "verified") return verified;

  try {
    await ensureStoreKey();
  } catch {
    return { kind: "notSaved" };
  }

  const saved = await savedHosts.save({ ...address, hostId: verified.hostId }, signal, replacing);

  if (saved.kind === "failed") return { kind: "notSaved" };

  if (saved.kind === "cancelled") return { kind: "cancelled" };
  await wipeDisplaced(saved.displaced);

  return { kind: "paired" };
}

/** Pairs `target` as `pairHost` does, giving up as silent when the host takes too long. Aborting `controller` cancels it. */
export async function pairWithin(
  target: HostAddress,
  controller: AbortController,
  replacing: SavedHost | undefined,
): Promise<PairResult> {
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, PAIR_TIMEOUT_MS);

  try {
    const result = await pairHost({ address: target, signal: controller.signal, replacing });

    return result.kind === "cancelled" && timedOut
      ? { kind: "silent", address: displayAddress(target) }
      : result;
  } catch (cause) {
    return { kind: "unexpected", detail: cause instanceof Error ? cause.message : String(cause) };
  } finally {
    clearTimeout(timer);
  }
}

async function verifyHost(address: HostAddress, signal: AbortSignal): Promise<Verification> {
  if (signal.aborted) return { kind: "cancelled" };

  const connecting = connect({
    url: address.url,
    client: APP_CLIENT,
    transport: { socket: nativeSocket },
  });

  const abandoned = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });

  try {
    const client = await Promise.race([connecting, abandoned]);
    void client.close();

    return signal.aborted ? { kind: "cancelled" } : { kind: "verified", hostId: client.hostId };
  } catch (cause) {
    if (signal.aborted) {
      void connecting.then((late) => late.close()).catch(() => undefined);

      return { kind: "cancelled" };
    }

    if (cause instanceof SdkError && cause.code === "unavailable") {
      return diagnose(address, signal);
    }

    if (cause instanceof SdkError) return classifyConnectFailure(cause, displayAddress(address));

    return { kind: "unexpected", detail: cause instanceof Error ? cause.message : String(cause) };
  }
}

async function diagnose(address: HostAddress, signal: AbortSignal): Promise<ConnectFailure> {
  const answer = await fetch(`${address.url}/api/control`, { signal }).catch(() => null);

  if (signal.aborted) return { kind: "cancelled" };

  if (answer === null) return { kind: "silent", address: displayAddress(address) };

  if (answer.status === TAILNET_REFUSED) return { kind: "refused" };

  return answer.status === UPGRADE_REQUIRED
    ? { kind: "mismatch", address: displayAddress(address) }
    : { kind: "wrongServer", address: displayAddress(address) };
}
