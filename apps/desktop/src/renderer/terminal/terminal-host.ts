import type { Connection } from "@nyte-ai/sdk/connect";
import type { LaneSocket } from "@nyte-ai/sdk/server/terminal";
import { getShellBridge } from "../lib/shell-bridge.ts";

/**
 * What a terminal tab talks to: the control connection for `terminals.*` calls, and sockets on
 * `/api/data` that follow a terminal's output, on the same server and through the same proxy.
 */
export interface TerminalHost {
  readonly connection: Pick<Connection, "call">;
  readonly open: (path: string, protocol: string) => LaneSocket;
  /** This device's name, which another device's terminal shows while this one owns the size. */
  readonly name: string;
}

const hosts = new WeakMap<Connection, TerminalHost>();

/** The URL the window's control socket dials, with `path` in place of `/api/control`. */
export function serverSocketUrl(path: string, search: string, location: Location): string {
  const override = new URLSearchParams(search).get("ws");
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const url = new URL(
    override !== null && override.length > 0
      ? override
      : `${protocol}//${location.host}/api/control`,
  );
  url.pathname = path;
  url.search = "";

  return url.href;
}

function deviceName(platform: string): string {
  switch (platform) {
    case "darwin":
      return "Mac";
    case "win32":
      return "Windows PC";
    case "linux":
      return "Linux PC";
    default:
      return "Desktop";
  }
}

function openBrowserSocket(path: string, protocol: string): LaneSocket {
  const socket = new WebSocket(serverSocketUrl(path, location.search, location), protocol);

  const addEventListener: LaneSocket["addEventListener"] = (
    type: "open" | "close" | "message",
    listener: (event: { readonly code?: number; readonly data: unknown }) => void,
  ): void => {
    if (type === "close") {
      socket.addEventListener("close", (event) => listener({ code: event.code, data: undefined }));
    } else if (type === "message") {
      socket.addEventListener("message", (event) => listener({ data: event.data }));
    } else socket.addEventListener("open", () => listener({ data: undefined }));
  };

  return {
    get binaryType() {
      return socket.binaryType;
    },
    set binaryType(value: string | undefined) {
      if (value === "arraybuffer" || value === "blob") socket.binaryType = value;
    },
    send(data) {
      if (socket.readyState === WebSocket.OPEN) socket.send(Uint8Array.from(data));
    },
    close() {
      socket.close();
    },
    addEventListener,
  };
}

export function terminalHost(connection: Connection): TerminalHost {
  let host = hosts.get(connection);

  if (host === undefined) {
    host = { connection, open: openBrowserSocket, name: deviceName(getShellBridge().platform) };
    hosts.set(connection, host);
  }

  return host;
}
