import { createServer } from "node:net";
import { afterAll, beforeAll, expect, test } from "vitest";
import WebSocket from "ws";
import {
  BYTES_CHUNK,
  BYTES_SUBPROTOCOL,
  BYTES_WINDOW,
  openByteStream,
} from "../src/server/bytes.ts";
import type { ByteStreamEvents, BytesSocket } from "../src/server/bytes.ts";
import { DATA_PATH } from "../src/server/terminal.ts";
import { SERVER_START_MS, startServer } from "../src/server/testing.ts";
import type { TestServer } from "../src/server/testing.ts";

const TICKET = "AAECAwQFBgcICQoLDA0ODw";

class FakeSocket implements BytesSocket {
  binaryType = "blob";
  readyState = 0;
  readonly sent: Uint8Array[] = [];
  closedWith: { code: number | undefined; reason: string | undefined } | null = null;
  private opened: (() => void)[] = [];
  private messaged: ((event: { readonly data: unknown }) => void)[] = [];

  send(data: Uint8Array): void {
    this.sent.push(data.slice());
  }

  close(code?: number, reason?: string): void {
    this.closedWith = { code, reason };
  }

  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
  addEventListener(
    type: "close",
    listener: (event: { readonly code?: number; readonly reason?: string }) => void,
  ): void;
  addEventListener(type: "error", listener: () => void): void;
  addEventListener(
    type: string,
    listener: (event: {
      readonly data: unknown;
      readonly code?: number;
      readonly reason?: string;
    }) => void,
  ): void {
    if (type === "open") this.opened.push(() => listener({ data: null }));
    if (type === "message") this.messaged.push(listener);
  }

  open(): void {
    for (const listener of this.opened) listener();
  }

  receive(...bytes: number[]): void {
    for (const listener of this.messaged) listener({ data: Uint8Array.from(bytes).buffer });
  }

  receiveAck(position: number): void {
    const frame = new Uint8Array(9);

    frame[0] = 0x03;
    new DataView(frame.buffer).setBigUint64(1, BigInt(position), true);
    for (const listener of this.messaged) listener({ data: frame.buffer });
  }
}

function recorder() {
  const got: Uint8Array[] = [];
  const log: string[] = [];
  const events: ByteStreamEvents = {
    data: (chunk) => got.push(chunk.slice()),
    end: () => log.push("end"),
    closed: (error) => log.push(error === null ? "closed" : `closed: ${error.message}`),
  };

  return { got, log, events };
}

async function welcomed(socket: FakeSocket, events: ByteStreamEvents) {
  const opening = openByteStream(socket, TICKET, events);

  socket.open();
  socket.receive(0x81);

  return opening;
}

test("it says hello with the ticket and opens on WELCOME", async () => {
  const socket = new FakeSocket();
  await welcomed(socket, recorder().events);

  expect(socket.binaryType).toBe("arraybuffer");
  expect([...(socket.sent[0] ?? [])]).toEqual([0x01, ...Array.from({ length: 16 }, (_, i) => i)]);
});

test("a REJECT fails the opening with the server's reason", async () => {
  const socket = new FakeSocket();
  const opening = openByteStream(socket, TICKET, recorder().events);

  socket.open();
  socket.receive(0x82, 0x01);

  await expect(opening).rejects.toThrow("the data ticket is unknown, already used or expired");
});

test("writes are cut into 64 KiB frames and wait for an ACK past the window", async () => {
  const socket = new FakeSocket();
  const stream = await welcomed(socket, recorder().events);
  const big = new Uint8Array(BYTES_WINDOW + BYTES_CHUNK);
  let done = false;
  const writing = stream.write(big).then(() => (done = true));

  await Promise.resolve();
  const frames = socket.sent.slice(1);

  expect(frames.every((frame) => frame[0] === 0x04 && frame.length <= 1 + BYTES_CHUNK)).toBe(true);
  expect(frames.reduce((sum, frame) => sum + frame.length - 1, 0)).toBe(BYTES_WINDOW);
  expect(done).toBe(false);

  socket.receiveAck(BYTES_CHUNK);
  await writing;

  expect(socket.sent.slice(1).reduce((sum, frame) => sum + frame.length - 1, 0)).toBe(big.length);
});

test("taking a quarter of the window sends an ACK of everything taken", async () => {
  const socket = new FakeSocket();
  const stream = await welcomed(socket, recorder().events);

  stream.taken(BYTES_WINDOW / 4 - 1);
  expect(socket.sent).toHaveLength(1);
  stream.taken(1);

  const frame = socket.sent[1] ?? new Uint8Array();

  expect(frame[0]).toBe(0x03);
  expect(new DataView(frame.buffer).getBigUint64(1, true)).toBe(BigInt(BYTES_WINDOW / 4));
});

test("both sides ending closes the stream normally", async () => {
  const socket = new FakeSocket();
  const { got, log, events } = recorder();
  const stream = await welcomed(socket, events);

  socket.receive(0x04, 104, 105);
  socket.receive(0x05);
  stream.end();
  await Promise.resolve();

  expect(new TextDecoder().decode(got[0])).toBe("hi");
  expect(log).toEqual(["end", "closed"]);
  expect(socket.closedWith?.code).toBe(1000);
});

test("a reset closes with 4012 and its reason, and stops writes", async () => {
  const socket = new FakeSocket();
  const { log, events } = recorder();
  const stream = await welcomed(socket, events);

  stream.reset("the browser went away");

  expect(socket.closedWith).toEqual({ code: 4012, reason: "the browser went away" });
  expect(log).toEqual(["closed: The data stream was reset: the browser went away"]);
  await expect(stream.write(Uint8Array.of(1))).rejects.toThrow();
});

test("rejects already-closed sockets, bad tickets, and trims multi-byte reset reasons to 123 UTF-8 bytes", async () => {
  const closed = new FakeSocket();

  closed.readyState = 3;
  await expect(openByteStream(closed, TICKET, recorder().events)).rejects.toThrow(
    "closed before it opened",
  );

  const badTicket = new FakeSocket();

  await expect(openByteStream(badTicket, "AAAA", recorder().events)).rejects.toThrow("16 bytes");
  expect(badTicket.closedWith?.code).toBe(1000);

  const utf8 = new FakeSocket();
  const stream = await welcomed(utf8, recorder().events);

  stream.reset("…".repeat(60));
  expect(new TextEncoder().encode(utf8.closedWith?.reason ?? "").length).toBeLessThanOrEqual(123);
});

let rig: TestServer;

beforeAll(async () => {
  rig = await startServer();
}, SERVER_START_MS);

afterAll(async () => {
  await rig.stop();
});

test("a stream from ports.forward reaches a TCP port on the server's machine and back", async () => {
  const echo = createServer((socket) => socket.pipe(socket));

  await new Promise<void>((listening) => echo.listen(0, "127.0.0.1", listening));
  const address = echo.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;

  try {
    const { ticket } = await rig.server.call("ports.forward", { port });
    const socket = new WebSocket(`ws+unix://${rig.socket}:${DATA_PATH}`, BYTES_SUBPROTOCOL);
    const { got, log, events } = recorder();
    const stream = await openByteStream(socket, ticket, events);

    await stream.write(new TextEncoder().encode("ping over the tailnet"));
    await expect
      .poll(() => new TextDecoder().decode(Buffer.concat(got)), { timeout: 3000, interval: 10 })
      .toBe("ping over the tailnet");

    stream.taken(Buffer.concat(got).length);
    stream.end();
    await expect.poll(() => log, { timeout: 3000, interval: 10 }).toContain("closed");
  } finally {
    echo.close();
  }
});
