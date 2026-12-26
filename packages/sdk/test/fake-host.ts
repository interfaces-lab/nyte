import { vi } from "vitest";
import type { ServerSocket } from "../src/server/client.ts";

export type Listener = (event: { readonly data: unknown }) => void;

interface Request {
  readonly id: string;
  readonly method: string;
  readonly params: unknown;
}

export interface FakeSocket extends ServerSocket {
  readonly requests: Request[];
  answer(id: string, result: object): void;
  refuse(id: string, code: string, message: string): void;
  emit(id: string, event: object): void;
  die(): void;
}

export interface FakeHost {
  readonly sockets: FakeSocket[];
  readonly dialledAt: number[];
  reachable: boolean;
  opens: boolean;
  reply: (socket: FakeSocket, request: Request) => void;
  readonly dial: () => ServerSocket;
}

export const INFO = { version: "fake", build: "fake", id: "server_fake", name: "fake" };

export function fakeHost(): FakeHost {
  const host: FakeHost = {
    sockets: [],
    dialledAt: [],
    reachable: true,
    opens: true,
    reply: (socket, request) => {
      if (request.method.endsWith(".watch")) return;
      socket.answer(request.id, request.method === "server.version" ? INFO : {});
    },
    dial: () => {
      const listeners: Record<"open" | "close" | "message", Listener[]> = {
        open: [],
        close: [],
        message: [],
      };
      let readyState = 0;
      let dead = false;
      const socket: FakeSocket = {
        requests: [],
        get readyState() {
          return readyState;
        },
        send(data) {
          if (dead) return;
          const frame: unknown = JSON.parse(String(data));
          if (typeof frame !== "object" || frame === null) return;
          if (!("method" in frame) || !("id" in frame)) return;
          const request = {
            id: String(frame.id),
            method: String(frame.method),
            params: "params" in frame ? frame.params : undefined,
          };
          socket.requests.push(request);
          queueMicrotask(() => host.reply(socket, request));
        },
        close() {
          if (readyState === 3 || dead) return;
          readyState = 3;
          for (const listener of listeners.close) listener({ data: null });
        },
        addEventListener(type: keyof typeof listeners, listener: Listener) {
          listeners[type].push(listener);
        },
        answer(id, result) {
          if (readyState !== 1) return;
          const data = JSON.stringify({ type: "response", id, result });
          for (const listener of listeners.message) listener({ data });
        },
        refuse(id, code, message) {
          if (readyState !== 1) return;
          const data = JSON.stringify({ type: "response", id, error: { code, message } });
          for (const listener of listeners.message) listener({ data });
        },
        emit(id, event) {
          if (readyState !== 1) return;
          const data = JSON.stringify({ type: "event", id, event });
          for (const listener of listeners.message) listener({ data });
        },
        die() {
          dead = true;
        },
      };
      host.sockets.push(socket);
      host.dialledAt.push(Date.now());
      const { reachable, opens } = host;
      queueMicrotask(() => {
        if (!reachable) return socket.close();
        if (!opens) return;
        readyState = 1;
        for (const listener of listeners.open) listener({ data: null });
      });
      return socket;
    },
  };
  return host;
}

export const tick = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
export const asked = (socket: FakeSocket | undefined, method: string): number =>
  socket?.requests.filter((request) => request.method === method).length ?? 0;
export const states = (sockets: FakeSocket[]): number[] =>
  sockets.map((socket) => socket.readyState);
export const suspend = (ms: number): void => {
  vi.setSystemTime(Date.now() + ms);
};
