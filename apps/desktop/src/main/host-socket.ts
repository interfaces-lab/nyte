import { SOCKET_LIMITS } from "@nyte-ai/schema";
import type { DialSocket } from "../shared/host-port.ts";
import WebSocket from "ws";

/** Opens a WebSocket to the host's socket. A `ws` socket throws an `error` event nobody listens for, which crashes main while the host is down, so the error is dropped: the `close` that follows it tells the window. */
export function socketDial(path: string): DialSocket {
  return (target, protocol) => {
    const socket = new WebSocket(`ws+unix://${path}:${target}`, [protocol], {
      maxPayload: SOCKET_LIMITS.maxFrameBytes,
    });

    socket.on("error", () => undefined);

    return socket;
  };
}
