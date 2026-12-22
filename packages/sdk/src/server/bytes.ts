export const BYTES_SUBPROTOCOL = "nyte.data.bytes.v1";

export const BYTES_WINDOW = 2 << 20;

export const BYTES_CHUNK = 64 << 10;

const HELLO = 0x01;
const ACK = 0x03;
const DATA = 0x04;
const END = 0x05;
const WELCOME = 0x81;
const REJECT = 0x82;
const NORMAL = 1000;
const RESET = 4012;
const MAX_REASON = 123;

export interface BytesSocket {
  binaryType: string;
  readonly readyState: number;
  send(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
  addEventListener(
    type: "close",
    listener: (event: { readonly code?: number; readonly reason?: string }) => void,
  ): void;
  addEventListener(type: "error", listener: () => void): void;
}

export interface ByteStreamEvents {
  data(chunk: Uint8Array): void;
  end(): void;
  closed(error: Error | null): void;
}

export interface ByteStream {
  write(chunk: Uint8Array): Promise<void>;
  end(): void;
  taken(bytes: number): void;
  reset(reason: string): void;
}

const REJECTED: Readonly<Record<number, string>> = {
  1: "the data ticket is unknown, already used or expired",
  5: "the data handshake was malformed",
  7: "the data stream needs the subprotocol its ticket was issued for",
};

const UTF8 = new TextEncoder();
const END_FRAME = Uint8Array.of(END);

function trimReason(reason: string): string {
  const bytes = UTF8.encode(reason);

  if (bytes.length <= MAX_REASON) return reason;
  let end = MAX_REASON;

  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end--;

  return new TextDecoder().decode(bytes.subarray(0, end));
}

function ticketBytes(ticket: string): Uint8Array {
  const standard = ticket.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(standard + "=".repeat((4 - (standard.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));

  if (bytes.length !== 16) throw new RangeError("a data ticket is 16 bytes of URL-safe base64");

  return bytes;
}

export function openByteStream(
  socket: BytesSocket,
  ticket: string,
  events: ByteStreamEvents,
): Promise<ByteStream> {
  const hello = new Uint8Array(17);

  hello[0] = HELLO;

  try {
    hello.set(ticketBytes(ticket), 1);
  } catch (cause) {
    try {
      socket.close(NORMAL);
    } catch {}

    return Promise.reject(cause instanceof Error ? cause : new Error(String(cause)));
  }

  if (socket.readyState >= 2) {
    return Promise.reject(new Error("The data stream closed before it opened."));
  }

  socket.binaryType = "arraybuffer";

  const txBuf = new Uint8Array(1 + BYTES_CHUNK);

  txBuf[0] = DATA;
  const ackBuf = new Uint8Array(9);

  ackBuf[0] = ACK;
  const ackView = new DataView(ackBuf.buffer);

  let welcomed = false;
  let sent = 0;
  let theyRead = 0;
  let read = 0;
  let reported = 0;
  let ended = false;
  let ending = false;
  let endedSent = false;
  let over: Error | null | undefined;
  let room: (() => void)[] = [];
  let writing: Promise<void> = Promise.resolve();
  const opening = Promise.withResolvers<ByteStream>();

  const finish = (error: Error | null): void => {
    if (over !== undefined) return;
    over = error;

    for (const wake of room) wake();
    room = [];

    if (!welcomed) opening.reject(error ?? new Error("The data stream closed before it opened."));
    else events.closed(error);
  };

  const safeSend = (frame: Uint8Array): boolean => {
    try {
      socket.send(frame);

      return true;
    } catch (cause) {
      finish(cause instanceof Error ? cause : new Error(String(cause)));

      return false;
    }
  };

  const safeClose = (code: number, reason?: string): void => {
    try {
      socket.close(code, reason);
    } catch {}
  };

  const reset = (reason: string): void => {
    if (over !== undefined) return;
    safeClose(RESET, trimReason(reason));
    finish(new Error(`The data stream was reset: ${reason}`));
  };

  const settle = (): void => {
    if (ended && endedSent && over === undefined) {
      safeClose(NORMAL);
      finish(null);
    }
  };

  const writeSerial = async (chunk: Uint8Array): Promise<void> => {
    for (let at = 0; at < chunk.length;) {
      while (over === undefined && sent - theyRead >= BYTES_WINDOW) {
        await new Promise<void>((wake) => room.push(wake));
      }

      if (over !== undefined) throw over ?? new Error("The data stream is closed.");
      if (endedSent) throw new Error("The data stream's writing side already ended.");
      const size = Math.min(chunk.length - at, BYTES_CHUNK, BYTES_WINDOW - (sent - theyRead));

      txBuf.set(chunk.subarray(at, at + size), 1);

      if (!safeSend(txBuf.subarray(0, 1 + size))) {
        throw over ?? new Error("The data stream is closed.");
      }

      sent += size;
      at += size;
    }
  };

  const stream: ByteStream = {
    write(chunk) {
      if (ending) return Promise.reject(new Error("The data stream's writing side already ended."));
      const next = writing.then(() => writeSerial(chunk));

      writing = next.catch(() => undefined);

      return next;
    },
    end() {
      if (ending || endedSent || over !== undefined) return;
      ending = true;
      writing = writing.then(() => {
        if (endedSent || over !== undefined) return;
        endedSent = true;
        if (safeSend(END_FRAME)) settle();
      });
    },
    taken(bytes) {
      read += bytes;

      if (ended || over !== undefined || read - reported < BYTES_WINDOW / 4) return;
      reported = read;
      ackView.setBigUint64(1, BigInt(read), true);
      safeSend(ackBuf);
    },
    reset,
  };

  socket.addEventListener("message", ({ data }) => {
    const frame = data instanceof ArrayBuffer ? new Uint8Array(data) : null;

    if (over !== undefined) return;

    if (frame === null || frame.length === 0) {
      reset("a data frame is a binary message that starts with its type");
      return;
    }

    if (!welcomed) {
      if (frame.length === 1 && frame[0] === WELCOME) {
        welcomed = true;
        opening.resolve(stream);
      } else if (frame.length === 2 && frame[0] === REJECT) {
        const reason = frame[1] ?? 0;

        safeClose(NORMAL);
        finish(
          new Error(
            REJECTED[reason] ?? `the data handshake was refused (reason ${String(reason)})`,
          ),
        );
      } else {
        reset("the server answered the handshake with neither WELCOME nor REJECT");
      }

      return;
    }

    switch (frame[0]) {
      case DATA:
        if (ended) reset("DATA came after END");
        else events.data(frame.subarray(1));
        break;
      case ACK: {
        if (frame.length !== 9) {
          reset("a data frame was malformed");
          break;
        }
        const position = Number(new DataView(frame.buffer, frame.byteOffset).getBigUint64(1, true));

        if (position > sent) {
          reset("ACK counted more than was sent");
          break;
        }
        theyRead = Math.max(theyRead, position);

        for (const wake of room) wake();
        room = [];
        break;
      }
      case END:
        if (ended || frame.length !== 1) {
          reset("a data frame was malformed");
          break;
        }
        ended = true;
        events.end();
        settle();
        break;
      default:
        reset("a data frame was malformed");
    }
  });
  socket.addEventListener("close", ({ code, reason }) => {
    if (code === NORMAL && ended && endedSent) finish(null);
    else if (code === RESET) finish(new Error(`The data stream was reset: ${reason ?? ""}`));
    else finish(new Error("The other side closed the data stream before it finished."));
  });
  socket.addEventListener("error", () => finish(new Error("Lost the data stream.")));

  if (socket.readyState === 1) safeSend(hello);
  else socket.addEventListener("open", () => safeSend(hello));

  return opening.promise;
}
