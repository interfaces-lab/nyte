import type { BytesSocket } from "@nyte-ai/sdk/server/bytes";
import type { ForwardLink, ForwardTarget, LoopbackPort } from "../src/computers/port-forward.ts";

/** The byte-stream frame that counts what the phone read. */
export const ACK = 0x03;

/** The byte-stream frame that carries data. */
export const DATA = 0x04;

/** The byte-stream frame that ends one side. */
export const END = 0x05;

const HELLO = 0x01;
const WELCOME = 0x81;
const TICKET = "AAECAwQFBgcICQoLDA0ODw";
const REFUSED = "dial tcp [::1]:3000: connect: connection refused";

/** One browser connection to a `FakeListener`: what it still sends, what it received and how it ended. */
export interface Browser {
  readonly sends: (Uint8Array | null)[];
  readonly received: number[];
  ended: boolean;
  closed: "open" | "closed" | "reset";
  wake?: () => void;
}

/** A phone's loopback: `taken` ports refuse to listen, `connect` is a browser arriving, `kill` is iOS closing the listener. */
export class FakeListener implements LoopbackPort {
  readonly taken = new Set<number>();
  readonly listened: number[] = [];
  readonly browsers = new Map<number, Browser>();
  stopped = false;
  private connected: ((event: { readonly id: number }) => void) | undefined;
  private killed: (() => void) | undefined;

  listen(port: number): Promise<number> {
    this.listened.push(port);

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

  stop(): void {
    this.stopped = true;
  }

  addListener(event: "connection", listener: (event: { readonly id: number }) => void): void;
  addListener(event: "stopped", listener: () => void): void;
  addListener(
    event: "connection" | "stopped",
    listener: (event: { readonly id: number }) => void,
  ): void {
    if (event === "connection") this.connected = listener;
    else this.killed = () => listener({ id: 0 });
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

  kill(): void {
    this.killed?.();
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

/** The computer's end of one data stream: it welcomes any ticket, `deliver` sends a frame, and a `refusing` port can't be connected to. */
export class FakeData implements BytesSocket {
  binaryType = "blob";
  readyState = 1;
  readonly frames: Uint8Array[] = [];
  closedWith: number | undefined;
  private readonly port: "listening" | "refusing";
  private readonly messages: ((event: { readonly data: unknown }) => void)[] = [];
  private readonly closes: ((event: { readonly data: unknown } & Close) => void)[] = [];

  constructor(port: "listening" | "refusing" = "listening") {
    this.port = port;
  }

  send(data: Uint8Array): void {
    const frame = data.slice();

    if (frame[0] !== HELLO) {
      this.frames.push(frame);

      return;
    }

    queueMicrotask(() => {
      this.deliver(Uint8Array.of(WELCOME));
      if (this.port === "refusing") this.drop(4012, REFUSED);
    });
  }

  close(code?: number): void {
    this.closedWith = code;
    this.drop(code, "");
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

  drop(code: number | undefined, reason: string): void {
    this.readyState = 3;
    for (const listener of this.closes) listener({ data: undefined, code, reason });
  }

  data(): number[] {
    return this.frames
      .filter((frame) => frame[0] === DATA)
      .flatMap((frame) => [...frame.subarray(1)]);
  }
}

/** A `ForwardLink` that records: `asked` holds the target of each ticket, `sockets` each stream, and `answering` is what the computer says of every port. */
export interface FakeLink extends ForwardLink {
  readonly asked: ForwardTarget[];
  readonly sockets: FakeData[];
  answering: boolean;
}

/** A link that opens each stream on the socket `make` gives. */
export function linkTo(make: () => FakeData = () => new FakeData()): FakeLink {
  const link: FakeLink = {
    asked: [],
    sockets: [],
    answering: true,
    answers: () => Promise.resolve(link.answering),
    ticket(target) {
      link.asked.push(target);

      return Promise.resolve(TICKET);
    },
    dataSocket() {
      const socket = make();

      link.sockets.push(socket);

      return socket;
    },
  };

  return link;
}

/** Resolves after every promise that is already settled has run its reactions. */
export const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0));
