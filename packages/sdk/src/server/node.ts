import WebSocket from "ws";
import { connect } from "./client.ts";
import type { Server, ServerSocket, Serving } from "./client.ts";

function openSocket(socketPath: string, serve?: readonly string[]): WebSocket {
  const query = ["hello=1", ...(serve ?? []).map((s) => `serve=${encodeURIComponent(s)}`)].join(
    "&",
  );
  return new WebSocket(`ws+unix://${socketPath}:/api/control?${query}`).on(
    "error",
    () => undefined,
  );
}

export function dial(socketPath: string, serving?: Serving): Server {
  const serve = Object.entries(serving ?? {}).flatMap(([k, v]) => (v === undefined ? [] : [k]));
  return connect(openSocket(socketPath, serve), serving);
}

export function localSocket(socketPath: string): (serve?: readonly string[]) => ServerSocket {
  return (serve) => openSocket(socketPath, serve);
}
