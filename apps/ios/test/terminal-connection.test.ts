import { encodeSize } from "@nyte-ai/sdk/server/terminal";
import type { LaneSocket } from "@nyte-ai/sdk/server/terminal";
import { describe, expect, test, vi } from "vitest";
import { TerminalConnection } from "../modules/nyte-terminal/src/terminal-connection.ts";
import type {
  ConnectionOptions,
  TerminalSurface,
} from "../modules/nyte-terminal/src/terminal-connection.ts";

type Listener = (event: { readonly code?: number; readonly data: unknown }) => void;

function fakeSocket() {
  const listeners = new Map<string, Listener[]>();
  const sent: Uint8Array[] = [];
  let closed = false;
  const emit = (type: string, data?: unknown): void => {
    for (const listener of listeners.get(type) ?? []) listener({ code: 1000, data });
  };
  const frame = (bytes: Uint8Array): void => emit("message", bytes.slice().buffer);
  const message = (type: number, head: readonly number[], body: Uint8Array): void => {
    const out = new Uint8Array(1 + head.length * 8 + body.length);
    const view = new DataView(out.buffer);
    out[0] = type;
    head.forEach((value, index) => view.setBigInt64(1 + index * 8, BigInt(value), true));
    out.set(body, 1 + head.length * 8);
    frame(out);
  };
  const socket: LaneSocket = {
    send: (data) => sent.push(Uint8Array.from(data)),
    close: () => {
      if (closed) return;
      closed = true;
      emit("close");
    },
    addEventListener: (type: string, listener: Listener) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
  };

  return {
    socket,
    get closed() {
      return closed;
    },
    open: () => emit("open"),
    welcome: () => frame(Uint8Array.of(0x81)),
    message,
    snapshot: (epoch: number, offset: number, screen: Uint8Array) =>
      message(0x10, [epoch, offset], screen),
    size(columns: number, rows: number, flags: number) {
      const name = new TextEncoder().encode("iPhone");
      const out = new Uint8Array(6 + name.length);
      out.set(encodeSize(columns, rows, "request"));
      out[5] = flags;
      out.set(name, 6);
      frame(out);
    },
    after: () => Number(new DataView(sent[0]?.buffer ?? new ArrayBuffer(33)).getBigInt64(25, true)),
    sizes: () => sent.filter((message) => message[0] === 0x12).map((message) => [...message]),
  };
}

function fakeSurface() {
  const calls: string[] = [];
  const surface: TerminalSurface = {
    restore: async (snapshot, size) => {
      calls.push(`restore ${String(snapshot.length)} of ${String(size)}`);
    },
    backfill: async (bytes) => {
      calls.push(`backfill ${String(bytes.length)}`);
    },
    write: async (bytes) => {
      calls.push(`write ${String(bytes.length)}`);
    },
    resize: async () => undefined,
    text: async () => "",
    showText: async () => undefined,
    focus: async () => undefined,
    blur: async () => undefined,
  };

  return { surface, calls };
}

function rig() {
  const sockets: ReturnType<typeof fakeSocket>[] = [];
  const asked: unknown[] = [];
  const options: ConnectionOptions = {
    terminal: "term_00000001-0000-4000-8000-000000000000",
    server: {
      call: async (_method: string, params: unknown) => {
        asked.push(params);

        return { ticket: "AAAAAAAAAAAAAAAAAAAAAA", expires: "" };
      },
      supports: () => true,
    },
    open: () => {
      const socket = fakeSocket();
      sockets.push(socket);

      return socket.socket;
    },
    client: "phone",
    name: "iPhone",
  };

  return {
    connection: new TerminalConnection(options),
    socket: async (index: number) => {
      await vi.waitFor(() => expect(sockets[index]).toBeDefined());
      const socket = sockets[index];
      if (socket === undefined) throw new Error("no socket");

      return socket;
    },
    sockets,
    asked,
  };
}

describe("history", () => {
  test("asks for the screen first and hands the scrollback to the surface between the output", async () => {
    const { connection, socket, asked } = rig();
    const { surface, calls } = fakeSurface();
    connection.mount(surface);
    const lane = await socket(0);
    lane.open();
    lane.welcome();
    lane.message(0x14, [1, 0, 10], new Uint8Array(3));
    lane.message(0x11, [0], new Uint8Array(2));
    lane.message(0x15, [], new Uint8Array(7));

    expect(asked).toEqual([{ stream_history: true }]);
    expect(calls).toEqual(["restore 3 of 10", "write 2", "backfill 7"]);
  });
});

describe("refresh", () => {
  test("restores a fresh screen and keeps the old lane until the new one owns the size", async () => {
    const { connection, socket, sockets } = rig();
    const { surface, calls } = fakeSurface();
    connection.mount(surface);
    connection.fitted(50, 20);
    connection.open();
    const old = await socket(0);
    old.open();
    old.welcome();
    old.snapshot(3, 0, new Uint8Array(2));
    old.size(50, 20, 1);

    connection.refresh();
    const fresh = await socket(1);
    fresh.open();
    expect(fresh.after()).toBe(-1);
    fresh.welcome();
    fresh.snapshot(3, 40, new Uint8Array(5));
    fresh.size(50, 20, 1);

    expect(calls).toEqual(["restore 2 of 2", "restore 5 of 5"]);
    expect(fresh.sizes()).toEqual([[...encodeSize(50, 20, "request")]]);
    expect(old.closed).toBe(false);
    fresh.size(50, 20, 3);
    expect(old.closed).toBe(true);
    expect(sockets).toHaveLength(2);
    expect(connection.snapshot()).toMatchObject({ phase: "live", size: { yours: true } });
  });
});
