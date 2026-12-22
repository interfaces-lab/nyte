import type { PairingLink, SavedHost } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";

export type { SavedHost };

export function pairingParams(link: PairingLink): Record<string, string> {
  return {
    address: link.host.address,
    server: link.host.id,
    name: link.host.name,
    token: link.token,
  };
}

export function displayAddress(host: Pick<SavedHost, "address">): string {
  return parseUrl(host.address)?.host ?? host.address;
}

export function controlUrl(address: string): string {
  return `${address.replace(/^http/u, "ws").replace(/\/$/u, "")}/api/control`;
}

export function describeError(cause: unknown): string {
  if (cause instanceof ServerError && cause.code === "unavailable") {
    return "Couldn’t reach your Mac. Check that Tailscale is on and the Mac is awake.";
  }

  return cause instanceof Error && cause.message !== "" ? cause.message : "Something went wrong.";
}

function parseUrl(text: string): URL | undefined {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
}
