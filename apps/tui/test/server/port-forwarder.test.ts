import { afterEach, expect, test } from "bun:test";
import { connect, createServer } from "node:net";
import type { Server } from "node:net";
import type { ConnectionState } from "@nyte-ai/sdk/connect";
import type { PortsListening } from "@nyte-ai/sdk/server";
import type { BytesSocket } from "@nyte-ai/sdk/server/bytes";
import { forwardable, forwardPorts } from "../../src/server/port-forwarder.ts";
import type { PortForwarder, PortsLink } from "../../src/server/port-forwarder.ts";

const OPEN: ConnectionState = {
  kind: "open",
  server: { version: "0", build: "b", schema: "s", id: "srv_1", name: "studio" },
  sameSchema: true,
};

class EchoingServer implements BytesSocket {
  binaryType = "blob";
  readyState = 1;
  private readonly delayMs: number;
  private readonly messaged: ((event: { readonly data: unknown }) => void)[] = [];

  constructor(delayMs = 0) {
    this.delayMs = delayMs;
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
    if (type === "message") this.messaged.push(listener);
  }

  send(frame: Uint8Array): void {
    const answer =
      frame[0] === 0x01
        ? Uint8Array.of(0x81)
        : frame[0] === 0x04 || frame[0] === 0x05
          ? frame.slice()
          : null;

    if (answer !== null) {
      const deliver = (): void => {
        if (this.readyState !== 1) return;
        for (const listener of this.messaged) listener({ data: answer.buffer });
      };

      if (this.delayMs > 0) setTimeout(deliver, this.delayMs);
      else queueMicrotask(deliver);
    }
  }

  close(): void {
    this.readyState = 3;
  }
}

function link(): PortsLink & {
  set(next: ConnectionState): void;
  list(snapshot: PortsListening): void;
} {
  let state = OPEN;
  const watchers = new Set<() => void>();
  const snapshots: PortsListening[] = [];
  let wake: (() => void) | null = null;

  return {
    state: {
      get: () => state,
      subscribe(listener) {
        watchers.add(listener);

        return () => watchers.delete(listener);
      },
    },
    set(next) {
      state = next;
      for (const listener of watchers) listener();
    },
    list(snapshot) {
      snapshots.push(snapshot);
      wake?.();
    },
    ticket: async () => "AAECAwQFBgcICQoLDA0ODw",
    async *ports(signal) {
      while (!signal.aborted) {
        const next = snapshots.shift();

        if (next !== undefined) yield next;
        else {
          await new Promise<void>((woken) => {
            wake = woken;
            signal.addEventListener("abort", () => woken(), { once: true });
          });
        }
      }
    },
  };
}

async function freePort(): Promise<number> {
  const probe = createServer();

  await new Promise<void>((listening) => probe.listen(0, "127.0.0.1", listening));
  const address = probe.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;

  await new Promise((closed) => probe.close(closed));

  return port;
}

function echoThrough(host: string, port: number, text: string): Promise<string> {
  return new Promise((answered, failed) => {
    const socket = connect({ host, port }, () => socket.end(text));
    let heard = "";

    socket.on("data", (chunk) => (heard += chunk.toString()));
    socket.on("end", () => answered(heard));
    socket.on("error", failed);
  });
}

const until = async (check: () => boolean): Promise<void> => {
  for (let tries = 0; tries < 200 && !check(); tries++) await Bun.sleep(10);
};

let forwarder: PortForwarder | null = null;
const blockers: Server[] = [];

afterEach(() => {
  forwarder?.close();
  forwarder = null;
  for (const blocker of blockers.splice(0)) blocker.close();
});

test("only unprivileged ports on loopback or every address are worth opening, once each", () => {
  expect([
    ...forwardable([
      { port: 5173, address: "127.0.0.1", pid: 1 },
      { port: 5173, address: "::1", pid: 1 },
      { port: 8080, address: "0.0.0.0", pid: 2 },
      { port: 80, address: "0.0.0.0", pid: 3 },
      { port: 9000, address: "192.168.1.5", pid: 4 },
    ]),
  ]).toEqual([5173, 8080]);
});

test("a server's port opens here on both 127.0.0.1 and ::1 and carries bytes both ways", async () => {
  const port = await freePort();
  const connection = link();

  forwarder = forwardPorts({
    connection,
    dataUrl: "wss://studio/api/data",
    openSocket: () => new EchoingServer(),
  });
  connection.list({ ports: [{ port, address: "127.0.0.1", pid: 1 }], complete: true });
  await until(() => forwarder?.forwarded().includes(port) === true);

  expect(await echoThrough("127.0.0.1", port, "hot reload")).toBe("hot reload");
  expect(await echoThrough("::1", port, "over ipv6")).toBe("over ipv6");
});

test("a port this Mac already uses stays the server's, and opens once it's free here", async () => {
  const port = await freePort();
  const blocker = createServer();

  await new Promise<void>((listening) => blocker.listen(port, "127.0.0.1", listening));
  blockers.push(blocker);

  const connection = link();

  forwarder = forwardPorts({
    connection,
    dataUrl: "wss://studio/api/data",
    openSocket: () => new EchoingServer(),
    retryMs: 20,
  });
  connection.list({ ports: [{ port, address: "127.0.0.1", pid: 1 }], complete: true });

  expect(await forwarder.ensure(port)).toBe(false);
  expect(forwarder.forwarded()).toEqual([]);

  await new Promise((closed) => blocker.close(closed));
  await until(() => forwarder?.forwarded().includes(port) === true);

  expect(forwarder.forwarded()).toEqual([port]);
});

test("losing the server closes every port here, and the next list opens them again", async () => {
  const port = await freePort();
  const connection = link();

  forwarder = forwardPorts({
    connection,
    dataUrl: "wss://studio/api/data",
    openSocket: () => new EchoingServer(),
  });
  connection.list({ ports: [{ port, address: "::", pid: 1 }], complete: true });
  await until(() => forwarder?.forwarded().length === 1);

  connection.set({ kind: "away", reason: "asleep", since: 0, unstable: false });

  expect(forwarder.forwarded()).toEqual([]);
  expect(
    await echoThrough("127.0.0.1", port, "x").then(
      () => "answered",
      () => "refused",
    ),
  ).toBe("refused");

  connection.set(OPEN);
  connection.list({ ports: [{ port, address: "::", pid: 1 }], complete: true });
  await until(() => forwarder?.forwarded().length === 1);

  expect(await echoThrough("127.0.0.1", port, "back")).toBe("back");
});

test("a port that left a complete list closes, and an incomplete list keeps what is open", async () => {
  const [first, second, third] = [await freePort(), await freePort(), await freePort()];
  const connection = link();

  forwarder = forwardPorts({
    connection,
    dataUrl: "wss://studio/api/data",
    openSocket: () => new EchoingServer(),
  });
  connection.list({
    ports: [
      { port: first, address: "127.0.0.1", pid: 1 },
      { port: second, address: "127.0.0.1", pid: 2 },
    ],
    complete: true,
  });
  await until(() => forwarder?.forwarded().length === 2);

  connection.list({ ports: [{ port: third, address: "127.0.0.1", pid: 3 }], complete: false });
  await until(() => forwarder?.forwarded().length === 3);
  expect(forwarder.forwarded()).toHaveLength(3);

  connection.list({ ports: [{ port: first, address: "127.0.0.1", pid: 1 }], complete: true });
  await until(() => forwarder?.forwarded().length === 1);
  expect(forwarder.forwarded()).toEqual([first]);
});

test("half-closed client sockets still receive delayed remote responses and ensured ports survive reconcile", async () => {
  const [port, other] = [await freePort(), await freePort()];
  const connection = link();

  forwarder = forwardPorts({
    connection,
    dataUrl: "wss://studio/api/data",
    openSocket: () => new EchoingServer(25),
  });
  expect(await forwarder.ensure(0)).toBe(false);
  expect(await forwarder.ensure(80)).toBe(false);
  expect(await forwarder.ensure(port)).toBe(true);

  connection.list({ ports: [{ port: other, address: "127.0.0.1", pid: 1 }], complete: true });
  await until(() => forwarder?.forwarded().includes(other) === true);
  expect(forwarder.forwarded()).toContain(port);
  expect(await echoThrough("127.0.0.1", port, "half-open over tailnet")).toBe(
    "half-open over tailnet",
  );
});
