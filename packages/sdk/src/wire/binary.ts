export type WireJson =
  | string
  | number
  | boolean
  | null
  | readonly WireJson[]
  | { readonly [key: string]: WireJson | undefined };

export const TAG_REQUEST_DEF = 0x01;

export const TAG_REQUEST_REF = 0x02;

export const TAG_RESPONSE = 0x03;

export const TAG_ERROR = 0x04;

export const TAG_EVENT = 0x05;

export const TAG_TEXT_DEF = 0x06;

export const TAG_TEXT_APPEND = 0x07;

export const TAG_BATCH = 0x08;

const FLAG_COMPRESSED = 0x01;

const FLAG_HAS_PAYLOAD = 0x02;

const EVENT_PAYLOAD = 0x01;

const EVENT_RUNTIME = 0x02;

const EVENT_TAILSCALE = 0x04;

const encoder = new TextEncoder();

const decoder = new TextDecoder();

export type DecodedControlFrame =
  | { readonly kind: "response"; readonly id: string; readonly payload: WireJson }
  | { readonly kind: "error"; readonly id: string; readonly error: WireJson }
  | {
      readonly kind: "event";
      readonly seq: number;
      readonly payload?: WireJson;
      readonly runtime?: WireJson;
      readonly tailscale?: WireJson;
    }
  | { readonly kind: "batch"; readonly frames: readonly DecodedControlFrame[] };

export interface ControlBinaryEncoder {
  encodeRequest(id: number, method: string, payload: WireJson | undefined): Uint8Array<ArrayBuffer>;
  encodeResponse(id: number, payload: WireJson | undefined): Uint8Array<ArrayBuffer>;
  encodeError(id: number, error: WireJson): Uint8Array<ArrayBuffer>;
  encodeEvent(event: {
    readonly seq: number;
    readonly payload?: WireJson;
    readonly runtime?: WireJson;
    readonly tailscale?: WireJson;
  }): Uint8Array<ArrayBuffer>;
  encodeBatch(frames: readonly Uint8Array[]): Uint8Array<ArrayBuffer>;
}

export interface ControlBinaryDecoder {
  decode(bytes: Uint8Array): DecodedControlFrame | undefined;
}

/**
 * Compact binary codec for `nyte.control.v1`: 16-bit method slot interning, varint IDs,
 * compact streamed text deltas (`TAG_TEXT_APPEND`), batching, and LZ4 block compression.
 */
export function createBinaryEncoder(): ControlBinaryEncoder {
  const methodSlots = new Map<string, number>();
  const textSlots = new Map<string, number>();
  let nextMethodSlot = 0;
  let nextTextSlot = 0;
  let lastTextPart = "";
  let lastTextRun: string | null = null;
  let lastTextSlot = -1;
  let writeBuf = new Uint8Array(65_536);
  const hashTable = new Int32Array(4096);

  const ensure = (needed: number): void => {
    if (needed <= writeBuf.byteLength) return;
    let size = writeBuf.byteLength;

    while (size < needed) size *= 2;
    writeBuf = new Uint8Array(size);
  };

  const encodeJsonField = (
    value: WireJson,
  ): { readonly bytes: Uint8Array; readonly compressed: boolean } => {
    const raw = encoder.encode(JSON.stringify(value));

    if (raw.byteLength < 256) return { bytes: raw, compressed: false };
    const packed = lzCompress(raw, hashTable);

    return packed !== undefined && packed.byteLength + 4 < raw.byteLength
      ? { bytes: packed, compressed: true }
      : { bytes: raw, compressed: false };
  };

  const writeIdFrame = (
    tag: number,
    id: number,
    body: { readonly bytes: Uint8Array; readonly compressed: boolean } | undefined,
    includeHasPayload: boolean,
  ): Uint8Array<ArrayBuffer> => {
    ensure(12 + (body?.bytes.byteLength ?? 0));
    let offset = 0;
    writeBuf[offset] = tag;
    offset += 1;
    offset = writeVarint(writeBuf, offset, id);
    writeBuf[offset] =
      (includeHasPayload && body !== undefined ? FLAG_HAS_PAYLOAD : 0) |
      (body?.compressed === true ? FLAG_COMPRESSED : 0);
    offset += 1;

    if (body !== undefined) {
      writeBuf.set(body.bytes, offset);
      offset += body.bytes.byteLength;
    }

    return writeBuf.slice(0, offset);
  };

  return {
    encodeRequest(id, method, payload) {
      let slot = methodSlots.get(method);
      const isNew = slot === undefined;

      if (slot === undefined) {
        slot = nextMethodSlot;
        nextMethodSlot += 1;
        methodSlots.set(method, slot);
      }

      const methodBytes = isNew ? encoder.encode(method) : undefined;
      const body = payload === undefined ? undefined : encodeJsonField(payload);
      ensure(16 + (methodBytes?.byteLength ?? 0) + (body?.bytes.byteLength ?? 0));

      let offset = 0;
      writeBuf[offset] = isNew ? TAG_REQUEST_DEF : TAG_REQUEST_REF;
      offset += 1;
      offset = writeVarint(writeBuf, offset, id);
      writeBuf[offset] = slot & 0xff;
      writeBuf[offset + 1] = (slot >>> 8) & 0xff;
      offset += 2;

      if (methodBytes !== undefined) {
        offset = writeVarint(writeBuf, offset, methodBytes.byteLength);
        writeBuf.set(methodBytes, offset);
        offset += methodBytes.byteLength;
      }

      writeBuf[offset] =
        (body !== undefined ? FLAG_HAS_PAYLOAD : 0) |
        (body?.compressed === true ? FLAG_COMPRESSED : 0);
      offset += 1;

      if (body !== undefined) {
        writeBuf.set(body.bytes, offset);
        offset += body.bytes.byteLength;
      }

      return writeBuf.slice(0, offset);
    },

    encodeResponse: (id, payload) =>
      writeIdFrame(
        TAG_RESPONSE,
        id,
        payload === undefined ? undefined : encodeJsonField(payload),
        true,
      ),

    encodeError: (id, error) => writeIdFrame(TAG_ERROR, id, encodeJsonField(error), false),

    encodeEvent(event) {
      const append = compactTextAppend(event);

      if (append !== undefined) {
        let slot: number | undefined;
        let isNew = false;

        if (lastTextSlot >= 0 && append.part === lastTextPart && append.run === lastTextRun) {
          slot = lastTextSlot;
        } else {
          const key = `${append.part}\0${append.run ?? ""}`;
          slot = textSlots.get(key);

          if (slot === undefined) {
            slot = nextTextSlot;
            nextTextSlot += 1;
            textSlots.set(key, slot);
            isNew = true;
          }
          lastTextPart = append.part;
          lastTextRun = append.run;
          lastTextSlot = slot;
        }

        const partBytes = isNew ? encoder.encode(append.part) : undefined;
        const runBytes = isNew && append.run !== null ? encoder.encode(append.run) : undefined;
        ensure(
          24 +
            (partBytes?.byteLength ?? 0) +
            (runBytes?.byteLength ?? 0) +
            append.append.length * 3,
        );
        let offset = 0;
        writeBuf[offset] = isNew ? TAG_TEXT_DEF : TAG_TEXT_APPEND;
        offset += 1;
        offset = writeVarint(writeBuf, offset, event.seq);
        writeBuf[offset] = slot & 0xff;
        writeBuf[offset + 1] = (slot >>> 8) & 0xff;
        offset += 2;

        if (partBytes !== undefined) {
          offset = writeVarint(writeBuf, offset, partBytes.byteLength);
          writeBuf.set(partBytes, offset);
          offset += partBytes.byteLength;
          offset = writeVarint(writeBuf, offset, runBytes?.byteLength ?? 0);

          if (runBytes !== undefined) {
            writeBuf.set(runBytes, offset);
            offset += runBytes.byteLength;
          }
        }

        offset = writeVarint(writeBuf, offset, append.version);
        offset = writeUtf8(writeBuf, offset, append.append);

        return writeBuf.slice(0, offset);
      }

      const payload = event.payload === undefined ? undefined : encodeJsonField(event.payload);
      const runtime = event.runtime === undefined ? undefined : encodeJsonField(event.runtime);
      const tailscale =
        event.tailscale === undefined ? undefined : encodeJsonField(event.tailscale);

      ensure(
        32 +
          (payload?.bytes.byteLength ?? 0) +
          (runtime?.bytes.byteLength ?? 0) +
          (tailscale?.bytes.byteLength ?? 0),
      );

      let offset = 0;
      writeBuf[offset] = TAG_EVENT;
      offset += 1;
      offset = writeVarint(writeBuf, offset, event.seq);
      writeBuf[offset] =
        (payload !== undefined ? EVENT_PAYLOAD : 0) |
        (runtime !== undefined ? EVENT_RUNTIME : 0) |
        (tailscale !== undefined ? EVENT_TAILSCALE : 0);
      offset += 1;

      for (const field of [payload, runtime, tailscale]) {
        if (field === undefined) continue;
        writeBuf[offset] = field.compressed ? FLAG_COMPRESSED : 0;
        offset += 1;
        offset = writeVarint(writeBuf, offset, field.bytes.byteLength);
        writeBuf.set(field.bytes, offset);
        offset += field.bytes.byteLength;
      }

      return writeBuf.slice(0, offset);
    },

    encodeBatch(frames) {
      let total = 10;

      for (const frame of frames) total += 5 + frame.byteLength;
      ensure(total);
      let offset = 0;
      writeBuf[offset] = TAG_BATCH;
      offset += 1;
      offset = writeVarint(writeBuf, offset, frames.length);

      for (const frame of frames) {
        offset = writeVarint(writeBuf, offset, frame.byteLength);
        writeBuf.set(frame, offset);
        offset += frame.byteLength;
      }

      return writeBuf.slice(0, offset);
    },
  };
}

export function createBinaryDecoder(): ControlBinaryDecoder {
  const textSlots = new Map<number, { readonly part: string; readonly run: string | null }>();

  const decodeField = (bytes: Uint8Array, compressed: boolean): WireJson =>
    JSON.parse(decoder.decode(compressed ? lzDecompress(bytes) : bytes));

  const decodeOne = (bytes: Uint8Array): DecodedControlFrame | undefined => {
    if (bytes.byteLength === 0) return undefined;
    const tag = bytes[0];
    let offset = 1;

    if (tag === TAG_RESPONSE || tag === TAG_ERROR) {
      const id = readVarint(bytes, offset);
      offset = id.next;
      const flags = bytes[offset] ?? 0;
      offset += 1;
      const body = bytes.subarray(offset);

      if (tag === TAG_ERROR) {
        return {
          kind: "error",
          id: String(id.value),
          error: decodeField(body, (flags & FLAG_COMPRESSED) !== 0),
        };
      }

      return {
        kind: "response",
        id: String(id.value),
        payload:
          (flags & FLAG_HAS_PAYLOAD) !== 0
            ? decodeField(body, (flags & FLAG_COMPRESSED) !== 0)
            : null,
      };
    }

    if (tag === TAG_TEXT_DEF || tag === TAG_TEXT_APPEND) {
      const seq = readVarint(bytes, offset);
      offset = seq.next;
      const slot = (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
      offset += 2;
      let target: { readonly part: string; readonly run: string | null } | undefined;

      if (tag === TAG_TEXT_DEF) {
        const partLen = readVarint(bytes, offset);
        offset = partLen.next;
        const part = decoder.decode(bytes.subarray(offset, offset + partLen.value));
        offset += partLen.value;
        const runLen = readVarint(bytes, offset);
        offset = runLen.next;
        const run =
          runLen.value === 0 ? null : decoder.decode(bytes.subarray(offset, offset + runLen.value));
        offset += runLen.value;
        target = { part, run };
        textSlots.set(slot, target);
      } else {
        target = textSlots.get(slot);
      }

      if (target === undefined) return undefined;
      const version = readVarint(bytes, offset);
      const append = decodeUtf8(bytes, version.next, bytes.byteLength);

      return {
        kind: "event",
        seq: seq.value,
        runtime: { part: target.part, run: target.run, version: version.value, append },
      };
    }

    if (tag === TAG_EVENT) {
      const seq = readVarint(bytes, offset);
      offset = seq.next;
      const mask = bytes[offset] ?? 0;
      offset += 1;

      const readTagged = (): WireJson => {
        const flags = bytes[offset] ?? 0;
        offset += 1;
        const len = readVarint(bytes, offset);
        offset = len.next;
        const slice = bytes.subarray(offset, offset + len.value);
        offset += len.value;

        return decodeField(slice, (flags & FLAG_COMPRESSED) !== 0);
      };

      const payload = (mask & EVENT_PAYLOAD) !== 0 ? readTagged() : undefined;
      const runtime = (mask & EVENT_RUNTIME) !== 0 ? readTagged() : undefined;
      const tailscale = (mask & EVENT_TAILSCALE) !== 0 ? readTagged() : undefined;

      return {
        kind: "event",
        seq: seq.value,
        ...(payload === undefined ? {} : { payload }),
        ...(runtime === undefined ? {} : { runtime }),
        ...(tailscale === undefined ? {} : { tailscale }),
      };
    }

    if (tag === TAG_BATCH) {
      const count = readVarint(bytes, offset);
      offset = count.next;
      const frames: DecodedControlFrame[] = [];

      for (let i = 0; i < count.value; i += 1) {
        const len = readVarint(bytes, offset);
        offset = len.next;
        const decoded = decodeOne(bytes.subarray(offset, offset + len.value));
        offset += len.value;

        if (decoded !== undefined) frames.push(decoded);
      }

      return { kind: "batch", frames };
    }

    return undefined;
  };

  return { decode: decodeOne };
}

/** Decodes an incoming binary request frame with per-connection method slot interning. */
export function createRequestDecoder() {
  const slots = new Map<number, string>();

  return {
    decode(bytes: Uint8Array): {
      readonly id: string;
      readonly method: string;
      readonly payload: WireJson | undefined;
    } {
      const tag = bytes[0];
      let offset = 1;
      const id = readVarint(bytes, offset);
      offset = id.next;
      const slot = (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
      offset += 2;
      let method: string | undefined;

      if (tag === TAG_REQUEST_DEF) {
        const methodLen = readVarint(bytes, offset);
        offset = methodLen.next;
        method = decoder.decode(bytes.subarray(offset, offset + methodLen.value));
        offset += methodLen.value;
        slots.set(slot, method);
      } else {
        method = slots.get(slot);
      }

      if (method === undefined) throw new Error(`Unknown method slot ${slot}`);
      const flags = bytes[offset] ?? 0;
      offset += 1;
      let payload: WireJson | undefined;

      if ((flags & FLAG_HAS_PAYLOAD) !== 0) {
        const body = bytes.subarray(offset);
        payload = JSON.parse(decoder.decode((flags & FLAG_COMPRESSED) !== 0 ? lzDecompress(body) : body));
      }

      return { id: String(id.value), method, payload };
    },
  };
}

function writeUtf8(buf: Uint8Array, offset: number, text: string): number {
  const len = text.length;

  for (let i = 0; i < len; i += 1) {
    const code = text.charCodeAt(i);

    if (code >= 0x80) {
      return offset + i + encoder.encodeInto(text.slice(i), buf.subarray(offset + i)).written;
    }
    buf[offset + i] = code;
  }

  return offset + len;
}

function decodeUtf8(buf: Uint8Array, start: number, end: number): string {
  const len = end - start;

  if (len === 0) return "";

  if (len <= 64) {
    let text = "";

    for (let i = start; i < end; i += 1) {
      const byte = buf[i] ?? 0;

      if (byte >= 0x80) return decoder.decode(buf.subarray(start, end));
      text += String.fromCharCode(byte);
    }

    return text;
  }

  return decoder.decode(buf.subarray(start, end));
}

function compactTextAppend(event: {
  readonly payload?: WireJson;
  readonly runtime?: WireJson;
  readonly tailscale?: WireJson;
}):
  | { readonly part: string; readonly run: string | null; readonly version: number; readonly append: string }
  | undefined {
  if (event.payload !== undefined || event.tailscale !== undefined) return undefined;
  const runtime = event.runtime;

  if (typeof runtime !== "object" || runtime === null || Array.isArray(runtime)) return undefined;

  if (!("part" in runtime) || !("run" in runtime) || !("version" in runtime) || !("append" in runtime)) {
    return undefined;
  }
  const { part, run, version, append } = runtime;

  if (
    typeof part !== "string" ||
    (run !== null && typeof run !== "string") ||
    typeof version !== "number" ||
    typeof append !== "string"
  ) {
    return undefined;
  }

  return { part, run, version, append };
}

function writeVarint(buf: Uint8Array, offset: number, value: number): number {
  let remaining = value >>> 0;
  let pos = offset;

  while (remaining >= 0x80) {
    buf[pos] = (remaining & 0x7f) | 0x80;
    pos += 1;
    remaining >>>= 7;
  }
  buf[pos] = remaining;

  return pos + 1;
}

function readVarint(buf: Uint8Array, offset: number): { readonly value: number; readonly next: number } {
  let result = 0;
  let shift = 0;
  let pos = offset;

  while (pos < buf.byteLength) {
    const byte = buf[pos] ?? 0;
    pos += 1;
    result |= (byte & 0x7f) << shift;

    if ((byte & 0x80) === 0) return { value: result >>> 0, next: pos };
    shift += 7;
  }

  return { value: result >>> 0, next: pos };
}

function writeExtraLen(out: Uint8Array, pos: number, value: number): number {
  let outPos = pos;

  if (value >= 15) {
    let rem = value - 15;

    while (rem >= 255) {
      out[outPos] = 255;
      outPos += 1;
      rem -= 255;
    }
    out[outPos] = rem;
    outPos += 1;
  }

  return outPos;
}

/**
 * Pure-TypeScript LZ4 block compressor with a 4-byte little-endian uncompressed-length prefix.
 * Runs identically across Hermes, JavaScriptCore, V8, and Node with zero native dependencies.
 */
export function lzCompress(input: Uint8Array, table = new Int32Array(4096)): Uint8Array | undefined {
  const length = input.byteLength;

  if (length < 16) return undefined;
  table.fill(-1);
  const out = new Uint8Array(4 + length + (length >>> 6) + 16);
  out[0] = length & 0xff;
  out[1] = (length >>> 8) & 0xff;
  out[2] = (length >>> 16) & 0xff;
  out[3] = (length >>> 24) & 0xff;
  let outPos = 4;
  let anchor = 0;
  let pos = 0;
  const limit = length - 5;

  while (pos < limit) {
    const seq =
      (input[pos] ?? 0) |
      ((input[pos + 1] ?? 0) << 8) |
      ((input[pos + 2] ?? 0) << 16) |
      ((input[pos + 3] ?? 0) << 24);
    const hash = (Math.imul(seq, 2_654_435_761) >>> 20) & 4095;
    const ref = table[hash] ?? -1;
    table[hash] = pos;

    if (
      ref < 0 ||
      pos - ref > 65_535 ||
      input[ref] !== input[pos] ||
      input[ref + 1] !== input[pos + 1] ||
      input[ref + 2] !== input[pos + 2] ||
      input[ref + 3] !== input[pos + 3]
    ) {
      pos += 1;
      continue;
    }

    let matchLen = 4;

    while (pos + matchLen < length && input[ref + matchLen] === input[pos + matchLen]) {
      matchLen += 1;
    }

    const literalLen = pos - anchor;
    const extraMatch = matchLen - 4;
    out[outPos] = (Math.min(15, literalLen) << 4) | Math.min(15, extraMatch);
    outPos = writeExtraLen(out, outPos + 1, literalLen);

    for (let i = 0; i < literalLen; i += 1) {
      out[outPos] = input[anchor + i] ?? 0;
      outPos += 1;
    }

    const dist = pos - ref;
    out[outPos] = dist & 0xff;
    out[outPos + 1] = (dist >>> 8) & 0xff;
    outPos = writeExtraLen(out, outPos + 2, extraMatch);

    pos += matchLen;
    anchor = pos;

    if (outPos >= length) return undefined;
  }

  const tailLen = length - anchor;
  out[outPos] = Math.min(15, tailLen) << 4;
  outPos = writeExtraLen(out, outPos + 1, tailLen);

  for (let i = 0; i < tailLen; i += 1) {
    out[outPos] = input[anchor + i] ?? 0;
    outPos += 1;
  }

  return outPos < length ? out.subarray(0, outPos) : undefined;
}

export function lzDecompress(input: Uint8Array): Uint8Array {
  const rawLen =
    ((input[0] ?? 0) |
      ((input[1] ?? 0) << 8) |
      ((input[2] ?? 0) << 16) |
      ((input[3] ?? 0) << 24)) >>>
    0;
  const out = new Uint8Array(rawLen);
  let inPos = 4;
  let outPos = 0;
  const inEnd = input.byteLength;

  const readExtra = (base: number): number => {
    let total = base;

    if (base === 15) {
      while (inPos < inEnd) {
        const extra = input[inPos] ?? 0;
        inPos += 1;
        total += extra;

        if (extra !== 255) break;
      }
    }

    return total;
  };

  while (inPos < inEnd) {
    const token = input[inPos] ?? 0;
    inPos += 1;
    const literalLen = readExtra(token >>> 4);

    for (let i = 0; i < literalLen; i += 1) {
      out[outPos] = input[inPos] ?? 0;
      outPos += 1;
      inPos += 1;
    }

    if (inPos + 2 > inEnd) break;
    const dist = (input[inPos] ?? 0) | ((input[inPos + 1] ?? 0) << 8);
    inPos += 2;

    if (dist === 0 || dist > outPos) throw new Error("Corrupt compressed control frame.");
    const matchLen = readExtra(token & 0x0f) + 4;
    let copyPos = outPos - dist;

    for (let i = 0; i < matchLen; i += 1) {
      out[outPos] = out[copyPos] ?? 0;
      outPos += 1;
      copyPos += 1;
    }
  }

  return outPos === rawLen ? out : out.subarray(0, outPos);
}
