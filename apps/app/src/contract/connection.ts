import { SdkError } from "@nyte-ai/sdk/client";

export interface HostEndpoint {
  readonly url: string;
  readonly version: string;
  readonly mediaOrigin?: string;
}

export interface ConnectionProblem {
  readonly kind: "network" | "denied" | "incompatible" | "server";
  readonly message: string;
}

const UNREACHABLE: ConnectionProblem = {
  kind: "network",
  message:
    "Can't reach the host. Check that this device is on the host's tailnet and the host serves over Tailscale.",
};

export function connectionProblem(cause: unknown): ConnectionProblem {
  if (!(cause instanceof SdkError)) return UNREACHABLE;

  switch (cause.code) {
    case "unauthenticated":
    case "denied":
      return { kind: "denied", message: cause.message };
    case "unavailable":
    case "timeout":
      return UNREACHABLE;
    case "stale":
      return {
        kind: "incompatible",
        message: "A different host answered at this address. Connect to it again.",
      };
    case "unknown":
    case "invalid":
    case "not_supported":
      return {
        kind: "incompatible",
        message:
          "The host runs a version of Nyte this app can't talk to. Update both, then try again.",
      };
    case "internal":
      return {
        kind: "server",
        message: "The host failed while this app attached. Try again, or check its logs.",
      };
    default: {
      const exhaustive: never = cause.code;

      return exhaustive;
    }
  }
}

const LOOPBACK = /^(?:localhost|\[::1\]|127(?:\.\d{1,3}){3})$/u;

export function hostAddress(text: string): string | undefined {
  const trimmed = text.trim();
  const link = URL.parse(trimmed);
  const named = link?.protocol === "nyte:" ? (link.searchParams.get("url") ?? "") : trimmed;
  const url = URL.parse(named.includes("://") ? named : `https://${named}`);

  if (
    url === null ||
    url.hostname === "" ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    return undefined;
  }

  return url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.test(url.hostname))
    ? url.origin
    : undefined;
}

export function pairingLink(address: string): string {
  return `nyte://connect?${new URLSearchParams({ url: address }).toString()}`;
}
