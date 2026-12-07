import { decodeError, isJsonObject, parseJson, SdkError } from "@nyte-ai/schema";
import type { Json } from "@nyte-ai/schema";
import { wireUrl } from "./control.ts";
import type { OpenWireSocket, WireSocket } from "./control.ts";

export interface DataTicket {
  readonly ticket: string;
  readonly subprotocol: string;
  readonly meta?: Json;
}

const DATA_PATH = "/api/data";

const FRAME_HELLO = 0x01;

const FRAME_ACK = 0x03;

const FRAME_WELCOME = 0x81;

const FRAME_REJECT = 0x82;

const WELCOME_BYTES = 32;

const CLOSE_FAILED = 4012;

const EMPTY_BYTES = new Uint8Array(0);

const UPLOAD_CHUNK_BYTES = 64 * 1024;

const ACK_BYTES = 256 * 1024;

export async function writeData(options: {
  readonly url: string;
  readonly ticket: DataTicket;
  readonly body: Uint8Array | ReadableStream<Uint8Array>;
  readonly socket?: OpenWireSocket;
  readonly signal?: AbortSignal;
}): Promise<Json> {
  if (options.signal?.aborted === true) {
    throw new SdkError("unavailable", "The upload was aborted.");
  }

  const open = options.socket ?? globalSocket;
  const socket = open(wireUrl(options.url, DATA_PATH), options.ticket.subprotocol);
  socket.binaryType = "arraybuffer";

  const welcomed = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<Json>();
  let settled = false;
  let closed = false;

  const fail = (error: SdkError): void => {
    if (settled) return;
    settled = true;
    welcomed.reject(error);
    answered.reject(error);
  };

  const onAbort = (): void => {
    fail(new SdkError("unavailable", "The upload was aborted."));
    if (!closed) socket.close(1000, "aborted");
  };

  options.signal?.addEventListener("abort", onAbort, { once: true });

  socket.addEventListener("open", () => {
    if (!settled) socket.send(hello(options.ticket.ticket));
  });

  socket.addEventListener("message", (event) => {
    if (event.data instanceof ArrayBuffer) {
      try {
        if (handshake(new Uint8Array(event.data))) welcomed.resolve();
      } catch (error) {
        fail(
          error instanceof SdkError
            ? error
            : new SdkError("internal", "Invalid data handshake response."),
        );
      }

      return;
    }

    if (typeof event.data === "string") {
      try {
        const parsed = parseJson(event.data);

        if (!isJsonObject(parsed)) {
          fail(new SdkError("internal", "The server sent a malformed upload response."));

          return;
        }

        if (parsed.error !== undefined) {
          const detail = isJsonObject(parsed.error) ? parsed.error.detail : undefined;
          const message =
            isJsonObject(parsed.error) && typeof parsed.error.message === "string"
              ? parsed.error.message
              : "The upload failed.";

          fail(detail === undefined ? new SdkError("internal", message) : decodeError(detail));

          return;
        }

        if (!settled) {
          settled = true;
          answered.resolve(parsed.ok ?? null);
        }
      } catch (error) {
        fail(
          error instanceof SdkError
            ? error
            : new SdkError("internal", "The server sent unreadable upload JSON."),
        );
      }
    }
  });

  socket.addEventListener("close", (event) => {
    closed = true;
    fail(
      new SdkError(
        "unavailable",
        event.reason === "" ? "The upload stream closed early." : event.reason,
        { retry: true },
      ),
    );
  });

  socket.addEventListener("error", () => socket.close());

  try {
    await welcomed.promise;

    if (options.body instanceof Uint8Array) {
      for (let offset = 0; offset < options.body.byteLength; offset += UPLOAD_CHUNK_BYTES) {
        if (settled) break;
        const end = Math.min(offset + UPLOAD_CHUNK_BYTES, options.body.byteLength);
        socket.send(sendableBytes(options.body.subarray(offset, end)));
      }
    } else {
      const reader = options.body.getReader();

      try {
        for (;;) {
          if (settled) break;
          const next = await reader.read();

          if (next.done) break;
          if (next.value.byteLength > 0) socket.send(sendableBytes(next.value));
        }
      } finally {
        reader.releaseLock();
      }
    }

    if (!settled) socket.send(EMPTY_BYTES);

    return await answered.promise;
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    if (!closed) socket.close(1000, "");
  }
}

export async function* readData(options: {
  readonly url: string;
  readonly ticket: DataTicket;
  readonly socket?: OpenWireSocket;
}): AsyncGenerator<Uint8Array> {
  const open = options.socket ?? globalSocket;
  const socket = open(wireUrl(options.url, DATA_PATH), options.ticket.subprotocol);
  socket.binaryType = "arraybuffer";
  const queue: Uint8Array[] = [];
  let head = 0;
  let wake: (() => void) | null = null;
  let ended: { readonly code: number; readonly reason: string } | null = null;
  let welcomed = false;
  let consumed = 0;
  let acked = 0;

  const signal = (): void => {
    wake?.();
    wake = null;
  };

  socket.addEventListener("open", () => socket.send(hello(options.ticket.ticket)));
  socket.addEventListener("message", (event) => {
    if (!(event.data instanceof ArrayBuffer)) return;
    queue.push(new Uint8Array(event.data));
    signal();
  });
  socket.addEventListener("close", (event) => {
    ended = { code: event.code, reason: event.reason };
    signal();
  });
  socket.addEventListener("error", () => socket.close());

  try {
    for (;;) {
      if (head < queue.length) {
        const chunk = queue[head];
        head += 1;

        if (head === queue.length) {
          queue.length = 0;
          head = 0;
        }

        if (chunk !== undefined) {
          if (welcomed) {
            yield chunk;
            consumed += chunk.byteLength;

            if (consumed - acked >= ACK_BYTES && ended === null) {
              acked = consumed;
              socket.send(ack(consumed));
            }

            continue;
          }

          welcomed = handshake(chunk);
          continue;
        }
      }

      if (ended !== null) {
        finish(ended, welcomed);

        return;
      }

      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  } finally {
    if (ended === null) socket.close(1000, "");
  }
}

export async function* readFrames(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<Json> {
  const decoder = new TextDecoder();
  let buf: Uint8Array = EMPTY_BYTES;
  let readPos = 0;
  let writePos = 0;

  for await (const chunk of chunks) {
    if (chunk.byteLength === 0) continue;
    const unread = writePos - readPos;

    if (unread === 0) {
      buf = chunk;
      readPos = 0;
      writePos = chunk.byteLength;
    } else {
      const needed = unread + chunk.byteLength;

      if (needed > buf.byteLength) {
        let capacity = Math.max(4096, buf.byteLength);

        while (capacity < needed) capacity *= 2;
        const grown = new Uint8Array(capacity);
        grown.set(buf.subarray(readPos, writePos), 0);
        buf = grown;
        readPos = 0;
        writePos = unread;
      } else if (writePos + chunk.byteLength > buf.byteLength) {
        buf.copyWithin(0, readPos, writePos);
        readPos = 0;
        writePos = unread;
      }

      buf.set(chunk, writePos);
      writePos += chunk.byteLength;
    }

    while (writePos - readPos >= 4) {
      const length =
        ((buf[readPos] ?? 0) |
          ((buf[readPos + 1] ?? 0) << 8) |
          ((buf[readPos + 2] ?? 0) << 16) |
          ((buf[readPos + 3] ?? 0) << 24)) >>>
        0;

      if (writePos - readPos < 4 + length) break;
      const record = parseJson(decoder.decode(buf.subarray(readPos + 4, readPos + 4 + length)));
      readPos += 4 + length;

      if (!isJsonObject(record)) {
        throw new SdkError("internal", "The server sent a frame that isn't a record.");
      }

      if (record.error !== undefined) throw decodeError(record.error);

      yield record.frame ?? null;
    }

    if (readPos === writePos) {
      readPos = 0;
      writePos = 0;
    }
  }
}

function sendableBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes);
}

function hello(ticket: string): Uint8Array<ArrayBuffer> {
  const base64 = ticket.replaceAll("-", "+").replaceAll("_", "/");
  const padded =
    base64.length % 4 === 0
      ? base64
      : base64.padEnd(base64.length + (4 - (base64.length % 4)), "=");
  const key = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
  const frame = new Uint8Array(1 + key.byteLength);
  frame[0] = FRAME_HELLO;
  frame.set(key, 1);

  return frame;
}

function ack(position: number): Uint8Array<ArrayBuffer> {
  const frame = new Uint8Array(9);
  frame[0] = FRAME_ACK;
  new DataView(frame.buffer).setBigUint64(1, BigInt(position), true);

  return frame;
}

function handshake(frame: Uint8Array): boolean {
  if (frame[0] === FRAME_WELCOME && frame.byteLength === WELCOME_BYTES) return true;

  if (frame[0] === FRAME_REJECT) {
    throw new SdkError(
      "unavailable",
      `The server refused the data ticket (reason ${frame[1] ?? 0}).`,
      {
        retry: true,
      },
    );
  }

  throw new SdkError(
    "internal",
    "The server answered the data handshake with a frame it doesn't define.",
  );
}

function finish(
  ended: { readonly code: number; readonly reason: string },
  welcomed: boolean,
): void {
  if (ended.code === 1000 && welcomed) return;

  if (ended.code === CLOSE_FAILED) throw new SdkError("internal", ended.reason);

  throw new SdkError(
    "unavailable",
    ended.reason === "" ? `The data stream closed (${ended.code}).` : ended.reason,
    {
      retry: true,
    },
  );
}

function globalSocket(url: string, protocol: string): WireSocket {
  const socket = new WebSocket(url, protocol);
  socket.binaryType = "arraybuffer";

  return socket;
}
