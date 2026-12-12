import { resolveScheme } from "expo-linking";
import { displayAddress } from "../computers/connection.ts";
import type { SavedHost } from "../computers/connection.ts";

export function appLink(path: string): string {
  return `${resolveScheme({})}://${path}`;
}

/** Opens a path on a saved host, switching to that host first. */
export function hostLink(connection: SavedHost, path: string): string {
  const host = `host/${encodeURIComponent(displayAddress(connection))}`;

  return appLink(path === "" ? host : `${host}/${path}`);
}
