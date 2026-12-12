import type { Result } from "./client.ts";

/**
 * The terminal subprotocol of `/api/data`, as `terminals.connect` describes it: raw output with
 * byte offsets, the screen as a libghostty snapshot, the size and who owns it, and the exit.
 * Frame tags are written out here, as the control socket's are; the server's tests and this
 * package's tests hold both sides to them.
 */
export const DATA_PATH = "/api/data";
export const TERMINAL_SUBPROTOCOL = "nyte.data.terminal.v1";

/** Unacknowledged output the server sends before it waits for an ACK. */
export const TERMINAL_WINDOW = 2 << 20;

export type TerminalTicket = Result<"terminals.connect">;

/** How a client's wanted size competes for the terminal: see `terminals.connect`. */
export type SizeMode = "request" | "take" | "give";

export interface TerminalHello {
  readonly ticket: string;
  readonly terminal: string;
  /** Names this view; the same across reconnects so an owner gets its size back. 1 to 64 bytes. */
  readonly client: string;
  /** The device's name for people, such as "iPhone". Up to 64 bytes. */
  readonly name: string;
  /** The last output applied, to resume right after it. */
  readonly resume?: { readonly epoch: number; readonly after: number };
}

export type TerminalFrame =
  | { readonly type: "welcome" }
  | { readonly type: "reject"; readonly reason: number }
  | {
      readonly type: "snapshot";
      readonly epoch: number;
      readonly offset: number;
      /** GHOSTSNP; empty for a terminal an earlier server ran. */
      readonly snapshot: Uint8Array;
    }
  | { readonly type: "data"; readonly offset: number; readonly bytes: Uint8Array }
  | {
      readonly type: "size";
      readonly columns: number;
      readonly rows: number;
      /** This client owns the size. */
      readonly yours: boolean;
      /** The frame answers a SIZE this client sent. */
      readonly answer: boolean;
      /** Who the terminal is sized for: a client's device, or the server's machine. */
      readonly name: string;
    }
  | {
      readonly type: "exit";
      readonly code: number | null;
      /** Milliseconds since 1970, or null when no one saw the process end. */
      readonly exitedAt: number | null;
    };

const HELLO = 0x01;
const ACK = 0x03;
const SNAPSHOT = 0x10;
const DATA = 0x11;
const SIZE = 0x12;
const EXIT = 0x13;
const WELCOME = 0x81;
const REJECT = 0x82;
const MODES: Readonly<Record<SizeMode, number>> = { request: 0, take: 1, give: 2 };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function base64url(text: string): Uint8Array {
  const standard = text.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(standard + "=".repeat((4 - (standard.length % 4)) % 4));

  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function short(field: string, value: string, least: number): Uint8Array {
  const bytes = encoder.encode(value);
  if (bytes.length < least || bytes.length > 64) {
    throw new RangeError(`${field} is ${String(bytes.length)} bytes; give ${String(least)} to 64`);
  }

  return bytes;
}

export function encodeHello(hello: TerminalHello): Uint8Array {
  const ticket = base64url(hello.ticket);
  if (ticket.length !== 16) throw new RangeError("a data ticket is 16 bytes of URL-safe base64");
  const client = short("client", hello.client, 1);
  const name = short("name", hello.name, 0);
  const terminal = encoder.encode(hello.terminal);

  const out = new Uint8Array(1 + 16 + 16 + 1 + client.length + 1 + name.length + terminal.length);
  const view = new DataView(out.buffer);
  let at = 0;
  out[at++] = HELLO;
  out.set(ticket, at);
  at += 16;
  view.setBigInt64(at, BigInt(hello.resume?.epoch ?? 0), true);
  view.setBigInt64(at + 8, BigInt(hello.resume?.after ?? -1), true);
  at += 16;
  out[at++] = client.length;
  out.set(client, at);
  at += client.length;
  out[at++] = name.length;
  out.set(name, at);
  out.set(terminal, at + name.length);

  return out;
}

export function encodeAck(offset: number): Uint8Array {
  const out = new Uint8Array(9);
  out[0] = ACK;
  new DataView(out.buffer).setBigInt64(1, BigInt(offset), true);

  return out;
}

export function encodeSize(columns: number, rows: number, mode: SizeMode): Uint8Array {
  const out = new Uint8Array(6);
  const view = new DataView(out.buffer);
  out[0] = SIZE;
  view.setUint16(1, columns, true);
  view.setUint16(3, rows, true);
  out[5] = MODES[mode];

  return out;
}

export function decodeFrame(frame: Uint8Array): TerminalFrame {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const int64 = (at: number) => Number(view.getBigInt64(at, true));

  switch (frame[0]) {
    case WELCOME:
      return { type: "welcome" };
    case REJECT:
      return { type: "reject", reason: frame[1] ?? 0 };
    case SNAPSHOT:
      return { type: "snapshot", epoch: int64(1), offset: int64(9), snapshot: frame.subarray(17) };
    case DATA:
      return { type: "data", offset: int64(1), bytes: frame.subarray(9) };
    case SIZE:
      return {
        type: "size",
        columns: view.getUint16(1, true),
        rows: view.getUint16(3, true),
        yours: ((frame[5] ?? 0) & 1) !== 0,
        answer: ((frame[5] ?? 0) & 2) !== 0,
        name: decoder.decode(frame.subarray(6)),
      };
    case EXIT: {
      const exitedAt = int64(6);

      return {
        type: "exit",
        code: frame[1] === 1 ? view.getInt32(2, true) : null,
        exitedAt: exitedAt === 0 ? null : exitedAt,
      };
    }
    default:
      throw new Error(`a terminal frame of type ${String(frame[0])} isn't one the server sends`);
  }
}

export interface LaneSocket {
  binaryType?: string;
  send(data: Uint8Array): void;
  close(): void;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "close", listener: (event: { readonly code?: number }) => void): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
}

/** Where a lane is in the output, to resume after a drop. */
export interface LanePosition {
  readonly epoch: number;
  readonly after: number;
}

/**
 * Follows one terminal over a socket opened on `DATA_PATH` with `TERMINAL_SUBPROTOCOL`. It sends
 * the HELLO, checks that output never skips or repeats, and acknowledges what `onFrame` has
 * applied. A frame's bytes are only valid during the call.
 */
export class TerminalLane {
  private epoch = 0;
  private at = -1;
  private acked = -1;
  private welcomed = false;
  private readonly socket: LaneSocket;

  constructor(
    socket: LaneSocket,
    hello: TerminalHello,
    onFrame: (frame: TerminalFrame) => void,
    onEnd: (reason: "exited" | "closed" | Error) => void,
  ) {
    this.socket = socket;
    let exited = false;
    if (hello.resume !== undefined) {
      this.epoch = hello.resume.epoch;
      this.at = this.acked = hello.resume.after;
    }
    socket.binaryType = "arraybuffer";
    socket.addEventListener("open", () => socket.send(encodeHello(hello)));
    socket.addEventListener("close", () => onEnd(exited ? "exited" : "closed"));
    socket.addEventListener("message", ({ data }) => {
      if (!(data instanceof ArrayBuffer)) return;
      let frame: TerminalFrame;
      try {
        frame = decodeFrame(new Uint8Array(data));
        this.follow(frame);
      } catch (error) {
        socket.close();
        onEnd(error instanceof Error ? error : new Error(String(error)));

        return;
      }
      if (frame.type === "exit") exited = true;
      if (frame.type === "reject") {
        onEnd(new Error(`the server refused the terminal stream (reason ${String(frame.reason)})`));
      }
      if (frame.type !== "welcome") onFrame(frame);
      if (this.at - this.acked >= TERMINAL_WINDOW / 4) {
        this.acked = this.at;
        socket.send(encodeAck(this.at));
      }
    });
  }

  /** What to put in the next HELLO's `resume` after this lane drops. */
  get position(): LanePosition | undefined {
    return this.at < 0 ? undefined : { epoch: this.epoch, after: this.at };
  }

  want(columns: number, rows: number, mode: SizeMode): void {
    this.socket.send(encodeSize(columns, rows, mode));
  }

  close(): void {
    this.socket.close();
  }

  private follow(frame: TerminalFrame): void {
    if (frame.type === "welcome") {
      this.welcomed = true;

      return;
    }
    if (!this.welcomed && frame.type !== "reject") {
      throw new Error("the server sent frames before WELCOME");
    }
    if (frame.type === "snapshot") {
      this.epoch = frame.epoch;
      this.at = this.acked = frame.offset;
    }
    if (frame.type === "data") {
      if (frame.offset !== this.at) {
        throw new Error(
          `output resumed at ${String(frame.offset)} after output that ended at ${String(this.at)}`,
        );
      }
      this.at += frame.bytes.length;
    }
  }
}
