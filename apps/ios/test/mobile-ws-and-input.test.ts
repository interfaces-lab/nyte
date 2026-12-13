import { describe, expect, test } from "vitest";
import { tailnetSocket } from "../src/computers/tailnet-socket.ts";
import type { TailnetSocketEvents, TailnetSocketLike } from "../src/computers/tailnet-socket.ts";

type Listeners = { readonly [Event in keyof TailnetSocketEvents]: Set<TailnetSocketEvents[Event]> };

function fakeNative(onClose: (listeners: Listeners) => void): {
  readonly native: TailnetSocketLike;
  readonly listeners: Listeners;
  readonly sent: (string | Uint8Array)[];
  readonly calls: { ready: number; released: number };
} {
  const listeners: Listeners = { open: new Set(), message: new Set(), close: new Set() };
  const sent: (string | Uint8Array)[] = [];
  const calls = { ready: 0, released: 0 };
  const native: TailnetSocketLike = {
    ready() {
      calls.ready += 1;
      for (const fn of listeners.open) fn();
    },
    sendText: (text) => sent.push(text),
    sendBytes: (bytes) => sent.push(bytes),
    close: () => onClose(listeners),
    addListener<Event extends keyof TailnetSocketEvents>(
      event: Event,
      listener: TailnetSocketEvents[Event],
    ) {
      listeners[event].add(listener);

      return { remove: () => listeners[event].delete(listener) };
    },
    release() {
      calls.released += 1;
    },
  };

  return { native, listeners, sent, calls };
}

describe("tailnetSocket", () => {
  test("calls native.ready on a microtask, delivers ordered frames and the close reason, tracks readyState, and ignores post-close sends", async () => {
    const { native, listeners, sent, calls } = fakeNative(() => undefined);
    const socket = tailnetSocket(native);
    const seen: unknown[] = [];
    socket.addEventListener("open", () => seen.push("open"));
    socket.addEventListener("message", (event) => seen.push(event.data));
    socket.addEventListener("close", (event) => seen.push(event));

    expect(socket.readyState).toBe(0);
    await Promise.resolve();
    expect(calls.ready).toBe(1);
    expect(socket.readyState).toBe(1);

    const raw = new Uint8Array([9, 8, 7]);
    for (const fn of listeners.message) {
      fn({ data: "hello" });
      fn({ data: raw });
    }
    const reason = "NSURLErrorDomain -1005: The network connection was lost.";
    for (const fn of listeners.close) fn({ code: 1006, reason });

    expect(socket.readyState).toBe(3);
    socket.send("dropped-after-close");
    expect(sent).toEqual([]);
    expect(seen).toEqual(["open", "hello", raw.buffer, { data: undefined, code: 1006, reason }]);
  });

  test("close() moves to closing, hears no late open or message, then removes its native listeners and releases the native socket once closed", async () => {
    const { native, listeners, calls } = fakeNative(() => undefined);
    const socket = tailnetSocket(native);
    const seen: string[] = [];
    socket.addEventListener("open", () => seen.push("open"));
    socket.addEventListener("message", () => seen.push("message"));
    socket.addEventListener("close", (event) => seen.push(`close:${String(event.code)}`));

    socket.close();
    expect(socket.readyState).toBe(2);
    for (const fn of listeners.open) fn();
    for (const fn of listeners.message) fn({ data: "late" });
    expect(socket.readyState).toBe(2);
    expect(seen).toEqual([]);

    for (const fn of listeners.close) fn({ code: 1000, reason: "" });
    expect(socket.readyState).toBe(3);
    expect(seen).toEqual(["close:1000"]);
    expect([listeners.open.size, listeners.message.size, listeners.close.size]).toEqual([0, 0, 0]);
    expect(calls.released).toBe(1);
  });
});
