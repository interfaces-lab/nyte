import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import WebSocket from "ws";
import type { OutboxStore, Saved } from "../connect/outbox.ts";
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

export function fileOutbox(path: string): OutboxStore {
  const read = (): Saved[] => {
    if (!existsSync(path)) return [];
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!Array.isArray(parsed)) throw new Error(`${path} doesn't hold a list of messages.`);
    return parsed.filter(
      (v: unknown): v is Saved =>
        typeof v === "object" &&
        v !== null &&
        "id" in v &&
        typeof v.id === "string" &&
        "chat" in v &&
        typeof v.chat === "string" &&
        "text" in v &&
        typeof v.text === "string" &&
        (!("files" in v) || Array.isArray(v.files)) &&
        "kind" in v &&
        (v.kind === "send" || (v.kind === "edit" && "entry" in v && typeof v.entry === "string")),
    );
  };
  const write = (saved: readonly Saved[]): void => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.tmp`, JSON.stringify(saved));
    renameSync(`${path}.tmp`, path);
  };
  return {
    load: read,
    save: (saved) => write([...read().filter((one) => one.id !== saved.id), saved]),
    remove(id) {
      const saved = read();
      const left = saved.filter((one) => one.id !== id);
      if (left.length !== saved.length) write(left);
    },
  };
}
