import { SOCKET_LIMITS } from "@nyte-ai/schema";
import type { OpenWireSocket } from "@nyte-ai/sdk/client";
import type { DialSocket } from "../shared/host-port.ts";
import WebSocket from "ws";

function unixSocket(socket: string, path: string, protocols: string[]): WebSocket {
  return new WebSocket(`ws+unix://${socket}:${path}`, protocols, {
    maxPayload: SOCKET_LIMITS.maxFrameBytes,
  });
}

export function appSocket(socket: string): OpenWireSocket {
  return (url, protocol) =>
    unixSocket(socket, new URL(url).pathname, protocol === undefined ? [] : [protocol]);
}

/** Opens a WebSocket to the host's socket. A `ws` socket throws an `error` event nobody listens for, which crashes main while the host is down, so the error is dropped: the `close` that follows it tells the window. */
export function socketDial(socket: string): DialSocket {
  return (path, protocol) => {
    const opened = unixSocket(socket, path, [protocol]);

    opened.on("error", () => undefined);

    return opened;
  };
}
