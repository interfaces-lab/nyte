import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";
import type { OutboxStore, Saved } from "../connect/outbox.ts";
import { connect, extensionHost, ServerError } from "./client.ts";
import type { Extension, Server, ServerErrorCode, ServerSocket, Serving } from "./client.ts";

const PERMANENT: ReadonlySet<ServerErrorCode> = new Set(["bad_request", "denied", "conflict"]);

function openSocket(socketPath: string, serve?: readonly string[]): WebSocket {
  const query = serve?.length
    ? `?${serve.map((s) => `serve=${encodeURIComponent(s)}`).join("&")}`
    : "";
  return new WebSocket(`ws+unix://${socketPath}:/api/control${query}`).on("error", () => undefined);
}

export function dial(socketPath: string, serving?: Serving): Server {
  const serve = Object.entries(serving ?? {}).flatMap(([k, v]) => (v === undefined ? [] : [k]));
  return connect(openSocket(socketPath, serve), serving);
}

/**
 * Runs extensions beside the server on its engine socket, reconnecting with backoff until `signal`
 * aborts. Rejects on permanent refusals (`bad_request`, `denied`, `conflict`).
 */
export async function runExtensions(
  socketPath: string,
  extensions: readonly Extension[],
  signal: AbortSignal,
  log: (line: string) => void = (line) => console.error(line),
): Promise<void> {
  const host = extensionHost(extensions);
  for (let wait = 100; !signal.aborted; wait = Math.min(wait * 2, 5000)) {
    const server = dial(socketPath, { extension: host.service });
    try {
      await server.call("server.version", {}, { signal });
      wait = 100;
      await host.register(server, signal);
      if (!signal.aborted) log(`the connection to the server closed; trying again in ${wait} ms`);
    } catch (error) {
      if (signal.aborted) break;
      if (error instanceof ServerError && PERMANENT.has(error.code)) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      log(`the server is unreachable (${reason}); trying again in ${wait} ms`);
    } finally {
      server.close();
    }
    if (signal.aborted) break;
    await sleep(wait, undefined, { signal }).catch(() => undefined);
  }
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
