import { SdkError } from "../errors.ts";
import { isJsonObject } from "../json.ts";
import type { Json } from "../json.ts";
import type { OutputFrame } from "../jobs.ts";
import { asSdkError, decodeError, encodeError } from "./errors.ts";
import { parseJson } from "./json-text.ts";

const DATA = 0;

const CONTROL = 1;

export function outputFrames(source: AsyncIterable<OutputFrame>): AsyncIterable<Uint8Array> {
  const encoder = new TextEncoder();

  return {
    async *[Symbol.asyncIterator]() {
      try {
        for await (const frame of source) {
          yield frame.kind === "bytes"
            ? framed(DATA, frame.data)
            : framed(CONTROL, encoder.encode(JSON.stringify(frame)));
        }
      } catch (error) {
        const failure = { kind: "error", error: encodeError(asSdkError(error)) };
        yield framed(CONTROL, encoder.encode(JSON.stringify(failure)));
      }
    },
  };
}

const EMPTY_BYTES = new Uint8Array(0);

const INITIAL_BUFFER_CAPACITY = 4096;

export async function* parseOutputFrames(
  chunks: AsyncIterable<Uint8Array>,
): AsyncGenerator<OutputFrame> {
  const decoder = new TextDecoder();
  let buffer: Uint8Array = EMPTY_BYTES;
  let head = 0;
  let tail = 0;
  let owned = false;

  for await (const chunk of chunks) {
    const chunkLen = chunk.byteLength;

    if (chunkLen === 0) continue;
    const pending = tail - head;

    if (pending === 0) {
      buffer = chunk;
      head = 0;
      tail = chunkLen;
      owned = false;
    } else if (owned && buffer.byteLength - tail >= chunkLen) {
      buffer.set(chunk, tail);
      tail += chunkLen;
    } else if (owned && buffer.byteLength >= pending + chunkLen) {
      buffer.copyWithin(0, head, tail);
      buffer.set(chunk, pending);
      head = 0;
      tail = pending + chunkLen;
    } else {
      const needed = pending + chunkLen;
      let capacity = Math.max(INITIAL_BUFFER_CAPACITY, owned ? buffer.byteLength * 2 : needed);

      while (capacity < needed) capacity *= 2;
      const next = new Uint8Array(capacity);
      next.set(buffer.subarray(head, tail), 0);
      next.set(chunk, pending);
      buffer = next;
      head = 0;
      tail = needed;
      owned = true;
    }

    while (tail - head >= 5) {
      const length =
        (((buffer[head + 1] ?? 0) << 24) |
          ((buffer[head + 2] ?? 0) << 16) |
          ((buffer[head + 3] ?? 0) << 8) |
          (buffer[head + 4] ?? 0)) >>>
        0;

      const start = head + 5;

      if (tail < start + length) break;
      const tag = buffer[head];
      head = start + length;

      if (tag === DATA) {
        yield { kind: "bytes", data: buffer.slice(start, head) };
        continue;
      }

      const control = decodeControl(parseJson(decoder.decode(buffer.subarray(start, head))));

      if (control !== null) yield control;
    }

    if (head === tail) {
      head = 0;
      tail = 0;

      if (!owned) buffer = EMPTY_BYTES;
    }
  }

  if (head < tail) {
    throw new SdkError("internal", "The output stream ended mid-frame.");
  }
}

function decodeControl(value: Json): OutputFrame | null {
  if (!isJsonObject(value)) return null;

  if (value.kind === "gap") return { kind: "gap" };

  if (value.kind === "exit") {
    return { kind: "exit", code: typeof value.code === "number" ? value.code : null };
  }

  if (value.kind === "error" && value.error !== undefined) throw decodeError(value.error);

  return null;
}

function framed(tag: number, payload: Uint8Array): Uint8Array {
  const length = payload.byteLength;
  const frame = new Uint8Array(5 + length);
  frame[0] = tag;
  frame[1] = (length >>> 24) & 0xff;
  frame[2] = (length >>> 16) & 0xff;
  frame[3] = (length >>> 8) & 0xff;
  frame[4] = length & 0xff;
  frame.set(payload, 5);

  return frame;
}
