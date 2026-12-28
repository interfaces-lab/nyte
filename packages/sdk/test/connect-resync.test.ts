import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { open } from "../src/connect/index.ts";
import type { ServerSocket } from "../src/server/client.ts";
import { INFO, tick } from "./fake-host.ts";
import type { Listener } from "./fake-host.ts";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

interface BinaryRequest {
  readonly id: number;
  readonly method: string;
  readonly params: unknown;
}

interface BinarySocket extends ServerSocket {
  readonly requests: BinaryRequest[];
  sendFrame(tag: number, id: number, body: unknown): void;
}

function readVarint(
  bytes: Uint8Array,
  start: number,
): { readonly value: number; readonly next: number } {
  let value = 0;
  let pos = start;
  for (let mult = 1; ; mult *= 128) {
    const byte = bytes[pos++] ?? 0;
    value += (byte & 0x7f) * mult;
    if ((byte & 0x80) === 0) return { value, next: pos };
  }
}

function encodeBinaryFrame(tag: number, id: number, body: unknown): ArrayBuffer {
  const payload = new TextEncoder().encode(JSON.stringify(body));
  const out = new Uint8Array(2 + payload.length);
  out[0] = tag;
  out[1] = id;
  out.set(payload, 2);
  return out.buffer;
}

function binaryHost(reply: (socket: BinarySocket, request: BinaryRequest) => void): {
  readonly sockets: BinarySocket[];
  readonly dial: () => ServerSocket;
} {
  const decoder = new TextDecoder();
  const sockets: BinarySocket[] = [];
  return {
    sockets,
    dial: () => {
      const listeners: Record<"open" | "close" | "message", Listener[]> = {
        open: [],
        close: [],
        message: [],
      };
      const slots = new Map<number, string>();
      let readyState = 0;
      const socket: BinarySocket = {
        requests: [],
        binaryType: "arraybuffer",
        get readyState() {
          return readyState;
        },
        send(data) {
          if (!(data instanceof Uint8Array) || data.length < 2) return;
          const tag = data[0];
          if (tag !== 1 && tag !== 7 && tag !== 8) return;
          const idRead = readVarint(data, 1);
          let pos = idRead.next;
          let method: string;
          if (tag === 7) {
            const slotRead = readVarint(data, pos);
            const lenRead = readVarint(data, slotRead.next);
            pos = lenRead.next + lenRead.value;
            method = decoder.decode(data.subarray(lenRead.next, pos));
            slots.set(slotRead.value, method);
          } else if (tag === 8) {
            const slotRead = readVarint(data, pos);
            pos = slotRead.next;
            method = slots.get(slotRead.value) ?? "";
          } else {
            const lenRead = readVarint(data, pos);
            pos = lenRead.next + lenRead.value;
            method = decoder.decode(data.subarray(lenRead.next, pos));
          }
          const params: unknown =
            pos < data.length ? JSON.parse(decoder.decode(data.subarray(pos))) : {};
          const request: BinaryRequest = { id: idRead.value, method, params };
          socket.requests.push(request);
          queueMicrotask(() => reply(socket, request));
        },
        close() {
          if (readyState === 3) return;
          readyState = 3;
          for (const listener of listeners.close) listener({ data: null });
        },
        addEventListener(type: keyof typeof listeners, listener: Listener) {
          listeners[type].push(listener);
        },
        sendFrame(tag, id, body) {
          if (readyState !== 1) return;
          const data = encodeBinaryFrame(tag, id, body);
          for (const listener of listeners.message) listener({ data });
        },
      };
      sockets.push(socket);
      queueMicrotask(() => {
        readyState = 1;
        for (const listener of listeners.open) listener({ data: null });
      });
      return socket;
    },
  };
}

test("turns.watch clears after on patchFailed so the retry fetches a fresh full snapshot", async () => {
  const chat = "chat_patch_reset";
  let watchAttempt = 0;
  const host = binaryHost((socket, request) => {
    if (request.method === "server.version") return socket.sendFrame(4, request.id, INFO);
    if (request.method !== "turns.watch") return;
    watchAttempt += 1;
    if (watchAttempt === 1) {
      socket.sendFrame(3, request.id, { sequence: "42", turns: [] });
      socket.sendFrame(9, request.id, [7, 1]);
    } else if (watchAttempt === 2) {
      socket.sendFrame(3, request.id, { sequence: "43", turns: [] });
    }
  });

  const connection = open(host.dial);
  const stop = new AbortController();

  await tick();
  const iter = connection
    .watch("turns.watch", { chat, after: "10" }, { signal: stop.signal })
    [Symbol.asyncIterator]();

  const first = await iter.next();
  expect(first).toMatchObject({ done: false, value: { sequence: "42" } });

  const recovered = await iter.next();
  expect(recovered).toMatchObject({ done: false, value: { sequence: "43" } });

  const watches = host.sockets[0]?.requests.filter((request) => request.method === "turns.watch");
  expect(watches?.map((request) => request.params)).toEqual([{ chat, after: "10" }, { chat }]);

  const waiting = iter.next();
  host.sockets[0]?.close();
  await tick(400);
  expect(host.sockets).toHaveLength(2);
  expect(
    host.sockets[1]?.requests.find((request) => request.method === "turns.watch")?.params,
  ).toEqual({
    chat,
    after: "43",
  });

  stop.abort();
  await expect(waiting).resolves.toEqual({ done: true, value: undefined });
  connection.close();
});

test("a watch whose patches keep failing starts over at once, then waits longer each time", async () => {
  const startedAt: number[] = [];
  const host = binaryHost((socket, request) => {
    if (request.method === "server.version") return socket.sendFrame(4, request.id, INFO);
    if (request.method !== "chats.watch") return;
    startedAt.push(Date.now());
    socket.sendFrame(3, request.id, { attempt: startedAt.length });
    socket.sendFrame(9, request.id, [7, 1]);
  });
  const connection = open(host.dial);

  await tick();
  const seen: unknown[] = [];
  const watching = (async () => {
    for await (const event of connection.watch("chats.watch", {})) {
      seen.push(event);
      if (seen.length === 6) return;
    }
  })();
  await tick(20_000);
  await watching;
  expect(seen).toEqual([1, 2, 3, 4, 5, 6].map((attempt) => ({ attempt })));
  const gaps = startedAt.slice(1).map((at, index) => at - (startedAt[index] ?? 0));

  expect(gaps[0]).toBe(0);
  expect(gaps.slice(1).every((gap) => gap > 0)).toBe(true);
  expect(gaps).toEqual(gaps.toSorted((a, b) => a - b));
  connection.close();
});
