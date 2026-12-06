import WebSocket from "ws";
import { connect } from "./client.ts";
import type { Server } from "./client.ts";

/**
 * Connects to a server on this machine through its Unix socket, `$NYTE_HOME/server/nyte.sock`.
 * A failed dial closes the socket, which fails every call with `unavailable`.
 */
export function dial(socketPath: string): Server {
  const socket = new WebSocket(`ws+unix://${socketPath}:/api/control`);

  socket.on("error", () => undefined);

  return connect(socket);
}
