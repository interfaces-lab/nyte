import { describe, expect, test } from "vitest";
import { wireSocket } from "../src/computers/tailnet-socket.ts";
import type { TailnetSocketEvents, TailnetSocketLike } from "../src/computers/tailnet-socket.ts";

describe("wireSocket", () => {
  test("calls native.ready on a microtask, delivers ordered frames, emits error before 1006 close, and ignores post-close sends", async () => {
    const listeners: {
      readonly [Event in keyof TailnetSocketEvents]: Set<TailnetSocketEvents[Event]>;
    } = { open: new Set(), message: new Set(), close: new Set() };
    const sent: (string | Uint8Array)[] = [];
    let readyCalls = 0;

    const native: TailnetSocketLike = {
      ready() {
        readyCalls += 1;
        for (const fn of listeners.open) fn();
      },
      sendText: (text) => sent.push(text),
      sendBytes: (bytes) => sent.push(bytes),
      close: (code, reason) => {
        for (const fn of listeners.close) fn({ code, reason });
      },
      addListener<Event extends keyof TailnetSocketEvents>(
        event: Event,
        listener: TailnetSocketEvents[Event],
      ) {
        listeners[event].add(listener);

        return undefined;
      },
    };

    const socket = wireSocket(native);
    const seen: unknown[] = [];
    socket.addEventListener("open", () => seen.push("open"));
    socket.addEventListener("message", (event) => seen.push(event.data));
    socket.addEventListener("error", () => seen.push("error"));
    socket.addEventListener("close", (event) => seen.push(`close:${event.code}`));

    await Promise.resolve();
    expect(readyCalls).toBe(1);

    const raw = new Uint8Array([9, 8, 7]);
    for (const fn of listeners.message) {
      fn({ data: "hello" });
      fn({ data: raw });
    }
    for (const fn of listeners.close) fn({ code: 1006, reason: "" });

    socket.send("dropped-after-close");
    expect(sent).toEqual([]);
    expect(seen).toEqual(["open", "hello", raw.buffer, "error", "close:1006"]);
  });
});
