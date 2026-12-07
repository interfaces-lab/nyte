import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import WebSocket from "ws";
import type { Dial } from "../connect/connection.ts";
import type { OutboxStore, Saved } from "../connect/outbox.ts";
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

export function localSocket(socketPath: string): Dial {
  return () => {
    const socket = new WebSocket(`ws+unix://${socketPath}:/api/control`);

    socket.on("error", () => undefined);

    return socket;
  };
}

function replaceWhole(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

export function fileOutbox(path: string): OutboxStore {
  const read = (): Saved[] => {
    if (!existsSync(path)) return [];
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));

    if (!Array.isArray(parsed)) throw new Error(`${path} doesn't hold a list of messages.`);

    return parsed.filter(
      (value: unknown): value is Saved =>
        typeof value === "object" &&
        value !== null &&
        "kind" in value &&
        (value.kind === "send" || value.kind === "edit") &&
        "id" in value &&
        typeof value.id === "string" &&
        "chat" in value &&
        typeof value.chat === "string" &&
        "text" in value &&
        typeof value.text === "string",
    );
  };

  const write = (saved: readonly Saved[]): void => replaceWhole(path, JSON.stringify(saved));

  return {
    load: read,
    save(saved) {
      write([...read().filter((one) => one.id !== saved.id), saved]);
    },
    remove(id) {
      const saved = read();
      const left = saved.filter((one) => one.id !== id);

      if (left.length !== saved.length) write(left);
    },
  };
}
