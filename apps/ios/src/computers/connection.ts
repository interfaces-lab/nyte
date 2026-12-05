import { SdkError } from "@nyte-ai/sdk";
import type { HostId } from "@nyte-ai/sdk";
import { asId } from "@nyte-ai/schema";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { SHARE_LOCATION } from "./connect-copy.ts";
import { pointsAtThisDevice } from "./tailnet-gate.ts";
import { DEVICE } from "../ui/device.ts";

/** Where a host answers and what this iPhone calls it. */
export interface HostAddress {
  readonly name: string;
  readonly url: string;
}

/**
 * A host this iPhone has paired with. `id` is this iPhone's own name for it: it keys everything
 * the app keeps for the host and survives an address edit. `hostId` is the id the host gave
 * itself at pairing; a different host answering at `url` is refused.
 */
export interface SavedHost extends HostAddress {
  readonly id: string;
  readonly hostId: HostId;
}

export interface SavedHosts {
  readonly hosts: readonly SavedHost[];
  readonly active: SavedHost;
}

const FORMAT = 2;

const SavedHostSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  name: Type.String({ minLength: 1 }),
  url: Type.String({ minLength: 1 }),
  hostId: Type.String({ minLength: 1 }),
});

const SavedHostsSchema = Type.Object({
  v: Type.Literal(FORMAT),
  hosts: Type.Array(SavedHostSchema, { minItems: 1 }),
  active: Type.String({ minLength: 1 }),
});

/** Reads the Keychain's saved hosts. Throws on anything else, including the format before host ids, which has to be paired again. */
export function parseStoredHosts(text: string): SavedHosts {
  const value: unknown = JSON.parse(text);

  if (!Value.Check(SavedHostsSchema, value)) throw new Error("The saved hosts are unreadable.");

  const hosts = value.hosts.map((host) => ({
    id: host.id,
    ...parseHostAddress(host),
    hostId: asId<"host">(host.hostId),
  }));

  const active = hosts.find((host) => host.id === value.active);

  if (active === undefined) throw new Error("The saved hosts are unreadable.");

  return { hosts, active };
}

export function storedHosts(saved: SavedHosts): string {
  const hosts = saved.hosts.map((host) => ({
    id: host.id,
    name: host.name,
    url: host.url,
    hostId: host.hostId,
  }));

  return JSON.stringify({ v: FORMAT, hosts, active: saved.active.id });
}

export function parseHostAddress(value: HostAddress): HostAddress {
  const rawUrl = pairedAddress(value.url.trim());

  if (rawUrl === "") {
    throw new Error("Enter the Mac's Tailscale address.");
  }

  const normalized = /^[a-z][a-z0-9+.-]*:\/\//iu.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  let url: URL;

  try {
    url = new URL(normalized);
  } catch {
    throw new Error("Enter a valid address, such as my-mac.tailnet.ts.net.");
  }

  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && pointsAtThisDevice(url.hostname))
  ) {
    throw new Error("Use the HTTPS Tailscale address Nyte shows on your Mac.");
  }

  if (url.username || url.password || url.search || url.hash) {
    throw new Error("Enter only the Mac's address.");
  }
  url.search = "";
  url.hash = "";

  return { name: value.name.trim() || defaultHostName(url), url: url.href.replace(/\/$/, "") };
}

export function parseScannedCode(text: string): HostAddress {
  if (!/^[a-z][a-z0-9+.-]*:/iu.test(text.trim())) {
    throw new Error("That code isn't a Nyte address.");
  }

  return parseHostAddress({ name: "", url: text });
}

function pairedAddress(text: string): string {
  if (!/^nyte:\/\/connect(?:[/?#]|$)/iu.test(text)) {
    if (/^nyte:/iu.test(text)) throw new Error("That link isn't a Nyte connection.");

    return text;
  }

  const url = new URL(text).searchParams.get("url");

  if (url === null) throw new Error("That link is missing the Mac's address.");

  return url.trim();
}

function defaultHostName(url: URL): string {
  const host = url.hostname;

  if (host === "localhost" || host === "[::1]" || /^\d+(?:\.\d+){3}$/u.test(host)) {
    return "My Mac";
  }

  return host.split(".")[0] || "My Mac";
}

export function displayAddress(host: HostAddress): string {
  return new URL(host.url).host;
}

/** A plain `Error`'s own message, or what `describeHostError` says of anything else. */
export function describeError(cause: unknown, newerHost: boolean): string {
  return cause instanceof Error && !(cause instanceof SdkError)
    ? cause.message
    : describeHostError(cause, newerHost);
}

export function describeHostError(cause: unknown, newerHost: boolean): string {
  if (!(cause instanceof SdkError)) return "Couldn't reach the host. Check that Nyte is running.";

  switch (cause.code) {
    case "unauthenticated":
    case "denied":
      return `Access refused by the host. Check Tailscale in ${SHARE_LOCATION} on your Mac.`;
    case "unknown":
      return "Your Mac couldn't find that.";
    case "unavailable":
      return "Couldn't reach the host. Check the address and that Tailscale is on.";
    case "stale":
      return "Another device changed this first. Try again.";
    case "invalid":
      return newerHost
        ? `Nyte on your Mac is newer than this app. Update Nyte on this ${DEVICE}.`
        : "The host couldn't complete the request.";
    case "internal":
      return "The host couldn't complete the request.";
    case "not_supported":
      return "The other device can't do that.";
    case "timeout":
      return "The other device didn't answer in time. Try again.";
    default: {
      const exhaustive: never = cause.code;

      return exhaustive;
    }
  }
}
