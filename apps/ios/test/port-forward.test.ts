import { expect, it } from "vitest";
import type { BytesSocket } from "@nyte-ai/sdk/server/bytes";
import { forwardPort, localUrl, loopbackPort } from "../src/computers/port-forward.ts";
import type { LoopbackPort } from "../src/computers/port-forward.ts";

const HELLO = 0x01;
const ACK = 0x03;
const DATA = 0x04;
const END = 0x05;
const WELCOME = 0x81;
const TICKET = "AAECAwQFBgcICQoLDA0ODw";

it("reads a link's port and moves the link to the port on this phone", () => {
  expect(loopbackPort("http://localhost:5173/app")).toBe(5173);
  expect(loopbackPort("https://localhost/")).toBe(443);
  expect(localUrl("http://127.0.0.1:3000/a?b=1#c", 49_152)).toBe("http://127.0.0.1:49152/a?b=1#c");
  expect(localUrl("http://[::1]/", 80)).toBe("http://localhost:80/");
});

interface Browser {
  readonly sends: (Uint8Array | null)[];
  readonly received: number[];
  ended: boolean;
  closed: "open" | "closed" | "reset";
  wake?: () => void;
}

class FakeListener implements LoopbackPort {
  readonly taken = new Set<number>();
  readonly browsers = new Map<number, Browser>();
  private connected: ((event: { readonly id: number }) => void) | undefined;

  listen(port: number): Promise<number> {
    if (this.taken.has(port)) return Promise.reject(new Error("Address already in use"));

    return Promise.resolve(port === 0 ? 49_152 : port);
  }

  async read(id: number): Promise<Uint8Array | null> {
    const browser = this.browser(id);

    while (browser.sends.length === 0) {
      if (browser.closed !== "open") throw new Error("The connection is closed.");
      await new Promise<void>((wake) => (browser.wake = wake));
    }

    return browser.sends.shift() ?? null;
  }

  write(id: number, bytes: Uint8Array): Promise<void> {
    this.browser(id).received.push(...bytes);

    return Promise.resolve();
  }

  end(id: number): void {
    this.browser(id).ended = true;
  }

  close(id: number, abort: boolean): void {
    const browser = this.browser(id);

    if (browser.closed === "open") browser.closed = abort ? "reset" : "closed";
    browser.wake?.();
  }

  stop(): void {}

  addListener(_event: "connection", listener: (event: { readonly id: number }) => void): void {
    this.connected = listener;
  }

  connect(...sends: (Uint8Array | null)[]): Browser {
    const browser: Browser = { sends, received: [], ended: false, closed: "open" };

    this.browsers.set(this.browsers.size + 1, browser);
    this.connected?.({ id: this.browsers.size });

    return browser;
  }

  send(browser: Browser, bytes: Uint8Array | null): void {
    browser.sends.push(bytes);
    browser.wake?.();
  }

  private browser(id: number): Browser {
    const browser = this.browsers.get(id);

    if (browser === undefined) throw new Error(`no connection ${String(id)}`);

    return browser;
  }
}

interface Close {
  readonly code?: number;
  readonly reason?: string;
}

class FakeData implements BytesSocket {
  binaryType = "blob";
  readyState = 1;
  readonly frames: Uint8Array[] = [];
  closedWith: number | undefined;
  private readonly messages: ((event: { readonly data: unknown }) => void)[] = [];
  private readonly closes: ((event: { readonly data: unknown } & Close) => void)[] = [];

  send(data: Uint8Array): void {
    const frame = data.slice();

    if (frame[0] === HELLO) queueMicrotask(() => this.deliver(Uint8Array.of(WELCOME)));
    else this.frames.push(frame);
  }

  close(code?: number): void {
    this.closedWith = code;
    this.readyState = 3;
    for (const listener of this.closes) listener({ data: undefined, code, reason: "" });
  }

  addEventListener(
    type: "open" | "message" | "close" | "error",
    listener: (event: { readonly data: unknown } & Close) => void,
  ): void {
    if (type === "message") this.messages.push(listener);
    else if (type === "close") this.closes.push(listener);
  }

  deliver(frame: Uint8Array): void {
    for (const listener of this.messages) listener({ data: frame.slice().buffer });
  }

  data(): number[] {
    return this.frames
      .filter((frame) => frame[0] === DATA)
      .flatMap((frame) => [...frame.subarray(1)]);
  }
}

const settle = () => new Promise((done) => setTimeout(done, 0));

const link = (socket: FakeData) => ({
  ticket: () => Promise.resolve(TICKET),
  dataSocket: () => socket,
});

it("listens on the host's own port when it is free here, and on any port when it isn't", async () => {
  const busy = new FakeListener();

  busy.taken.add(3000);

  expect(await forwardPort(3000, link(new FakeData()), new FakeListener())).toBe(3000);
  expect(await forwardPort(3000, link(new FakeData()), busy)).toBe(49_152);
});

it("carries a browser's connection to the host's port and back", async () => {
  const listener = new FakeListener();
  const socket = new FakeData();

  await forwardPort(3000, link(socket), listener);
  const browser = listener.connect(Uint8Array.of(1, 2, 3));

  await settle();
  expect(socket.data()).toEqual([1, 2, 3]);

  socket.deliver(Uint8Array.of(DATA, 9, 8));
  await settle();
  expect(browser.received).toEqual([9, 8]);

  listener.send(browser, null);
  await settle();
  expect(socket.frames.at(-1)).toEqual(Uint8Array.of(END));

  socket.deliver(Uint8Array.of(END));
  await settle();
  expect(browser.ended).toBe(true);
  expect(socket.closedWith).toBe(1000);
  expect(browser.closed).toBe("closed");
});

it("acknowledges what reached the browser so the host keeps sending", async () => {
  const listener = new FakeListener();
  const socket = new FakeData();

  await forwardPort(3000, link(socket), listener);
  const browser = listener.connect();

  await settle();
  const chunk = new Uint8Array(1 + (64 << 10));

  chunk[0] = DATA;
  for (let i = 0; i < 9; i++) socket.deliver(chunk);
  await settle();

  expect(browser.received).toHaveLength(9 * (64 << 10));
  expect(socket.frames.some((frame) => frame[0] === ACK)).toBe(true);
});

it("resets the host's stream when the browser's connection breaks", async () => {
  const listener = new FakeListener();
  const socket = new FakeData();

  await forwardPort(3000, link(socket), listener);
  const browser = listener.connect();

  await settle();
  listener.close(1, true);
  await settle();

  expect(browser.closed).toBe("reset");
  expect(socket.closedWith).toBe(4012);
});
