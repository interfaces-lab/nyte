import { resolveScheme } from "expo-linking";
import { displayAddress } from "../computers/connection.ts";
import type { HostAddress } from "../computers/connection.ts";

export function appLink(path: string): string {
  return `${resolveScheme({})}://${path}`;
}

/**
 * Opens `path` on the saved host `connection`, switching to it first. Saved hosts are keyed by URL,
 * so the link names the host by its URL's address, which stays the same while the host is saved.
 */
export function hostLink(connection: HostAddress, path: string): string {
  const host = `host/${encodeURIComponent(displayAddress(connection))}`;

  return appLink(path === "" ? host : `${host}/${path}`);
}
