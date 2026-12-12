import { createMMKV } from "react-native-mmkv";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { LaneSocket } from "@nyte-ai/sdk/server/terminal";
import { hostSocket } from "../computers/tailnet.ts";

export interface TerminalTransport {
  /** The app's connection, which starts, types into, reruns and lists terminals. */
  readonly connection: Connection;
  /** Opens a socket on the server at a path, such as the terminal's lane on `/api/data`. */
  readonly open: (path: string, protocol: string) => LaneSocket;
}

const store = createMMKV({ id: "nyte.terminal" });
const CLIENT_KEY = "client";

/**
 * This phone's name for itself on every terminal: the server gives a client that owned a
 * terminal's size its size back when it returns under the same name.
 */
export function terminalClient(): string {
  const known = store.getString(CLIENT_KEY);

  if (known !== undefined) return known;
  const made = `phone-${crypto.randomUUID()}`;
  store.set(CLIENT_KEY, made);

  return made;
}

/**
 * Terminals on the server at `address` (such as `https://studio.tailnet.ts.net`), over the app's
 * one connection. Only the data lanes open sockets of their own.
 */
export function terminalTransport(connection: Connection, address: string): TerminalTransport {
  const base = address.replace(/^http/u, "ws").replace(/\/$/u, "");

  return { connection, open: (path, protocol) => hostSocket(`${base}${path}`, protocol) };
}
