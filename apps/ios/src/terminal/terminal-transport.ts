import { createMMKV } from "react-native-mmkv";
import { open } from "@nyte-ai/sdk/connect";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ServerSocket } from "@nyte-ai/sdk/server";
import type { LaneSocket } from "@nyte-ai/sdk/server/terminal";
import { hostSocket } from "../computers/tailnet.ts";

interface HostSocket extends LaneSocket {
  send(data: string | Uint8Array): void;
}

export interface TerminalTransport {
  /** The control socket terminals are started, typed into and rerun on. */
  readonly connection: Connection;
  /** Opens a socket on the host at a path, such as the terminal's lane on `/api/data`. */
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

export function terminalTransport(url: string): TerminalTransport {
  const base = url.replace(/^http/u, "ws").replace(/\/$/u, "");
  const socket = (path: string, protocol?: string): HostSocket =>
    hostSocket(`${base}${path}`, protocol);

  return {
    connection: open(() => withReadyState(socket("/api/control"))),
    open: (path, protocol) => socket(path, protocol),
  };
}

function withReadyState(socket: HostSocket): ServerSocket {
  let readyState = 0;
  socket.addEventListener("open", () => {
    readyState = 1;
  });
  socket.addEventListener("close", () => {
    readyState = 3;
  });

  function addEventListener(type: "open" | "close", listener: () => void): void;
  function addEventListener(
    type: "message",
    listener: (event: { readonly data: unknown }) => void,
  ): void;
  function addEventListener(
    type: "open" | "close" | "message",
    listener: (event: { readonly data: unknown }) => void,
  ): void {
    const bare = (): void => listener({ data: undefined });
    if (type === "message") socket.addEventListener("message", listener);
    if (type === "open") socket.addEventListener("open", bare);
    if (type === "close") socket.addEventListener("close", bare);
  }

  return {
    get readyState() {
      return readyState;
    },
    binaryType: "arraybuffer",
    send: (data) => socket.send(data),
    close: () => socket.close(),
    addEventListener,
  };
}
