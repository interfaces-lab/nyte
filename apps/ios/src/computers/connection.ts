import { SdkError } from "@nyte-ai/sdk";
import { SHARE_LOCATION } from "./connect-copy.ts";
import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";

const ConnectionSchema = Type.Object({
  name: Type.String({ minLength: 1 }),
  url: Type.String({ minLength: 1 }),
});

export type Connection = Static<typeof ConnectionSchema>;

const SavedHostsSchema = Type.Object({
  hosts: Type.Array(ConnectionSchema, { minItems: 1 }),
  active: Type.String({ minLength: 1 }),
});

export interface SavedHosts {
  readonly hosts: readonly Connection[];
  readonly active: Connection;
}

export function parseStoredHosts(text: string): SavedHosts {
  const value: unknown = JSON.parse(text);

  if (Value.Check(ConnectionSchema, value)) {
    const only = parseConnection(value);

    return { hosts: [only], active: only };
  }

  if (!Value.Check(SavedHostsSchema, value)) throw new Error("The saved hosts are unreadable.");
  const hosts = value.hosts.map(parseConnection);
  const active = hosts.find((host) => host.url === value.active);

  if (active === undefined) throw new Error("The saved hosts are unreadable.");

  return { hosts, active };
}

export function storedHosts(saved: SavedHosts): string {
  return JSON.stringify({ hosts: saved.hosts, active: saved.active.url });
}

export function parseConnection(value: {
  readonly name: string;
  readonly url: string;
}): Connection {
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

  const loopback =
    url.hostname === "localhost" ||
    url.hostname === "[::1]" ||
    /^127(\.\d{1,3}){3}$/u.test(url.hostname);

  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("Use the HTTPS Tailscale address Nyte shows on your Mac.");
  }

  if (url.username || url.password || url.search || url.hash) {
    throw new Error("Enter only the Mac's address.");
  }
  url.search = "";
  url.hash = "";

  return { name: value.name.trim() || defaultHostName(url), url: url.href.replace(/\/$/, "") };
}

export function parseScannedCode(text: string): Connection {
  if (!/^[a-z][a-z0-9+.-]*:/iu.test(text.trim())) {
    throw new Error("That code isn't a Nyte address.");
  }

  return parseConnection({ name: "", url: text });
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

export function displayAddress(connection: Connection): string {
  return new URL(connection.url).host;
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
        ? "Nyte on your Mac is newer than this app. Update Nyte on this iPhone."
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
