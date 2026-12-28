import type { Connection } from "@nyte-ai/sdk/connect";
import type { LaneSocket } from "@nyte-ai/sdk/server/terminal";
import { getShellBridge } from "../lib/shell-bridge.ts";

export interface TerminalHost {
  readonly connection: Pick<Connection, "call" | "watch" | "supports">;
  readonly open: (path: string, protocol: string) => LaneSocket;
  readonly name: string;
}

const hosts = new WeakMap<Connection, TerminalHost>();

function serverSocketUrl(path: string, search: string, location: Location): string {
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

const NAME_BYTES = 64;

function deviceName(connection: Connection): string {
  const state = connection.state.get();
  const name = state.kind === "open" ? state.server.name : "";
  const fits = name !== "" && new TextEncoder().encode(name).length <= NAME_BYTES;

  return fits ? name : platformName(getShellBridge().platform);
}

function platformName(platform: string): string {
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
    host = {
      connection,
      open: openBrowserSocket,
      get name() {
        return deviceName(connection);
      },
    };
    hosts.set(connection, host);
  }

  return host;
}
