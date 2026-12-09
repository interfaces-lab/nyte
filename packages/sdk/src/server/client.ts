import { errorCodes } from "./api.gen.ts";
import type { Methods } from "./api.gen.ts";

export type * from "./api.gen.ts";
export { errorCodes, methods, schemaHash } from "./api.gen.ts";

/** The socket a client talks through: a browser `WebSocket`, or `ws` on a Unix socket. */
export interface ServerSocket {
  readonly readyState: number;
  binaryType?: string;
  send(data: string | Uint8Array): void;
  close(): void;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "close", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
}

export type ServerErrorCode = (typeof errorCodes)[number] | "unavailable" | "unknown";

export class ServerError extends Error {
  readonly code: ServerErrorCode;

  constructor(code: ServerErrorCode, message: string) {
    super(message);
    this.name = "ServerError";
    this.code = code;
  }
}

export interface CallOptions {
  /** Aborting cancels the call on the server. A call rejects with the signal's reason, and a stream ends. */
  readonly signal?: AbortSignal;
}

/** The name of a method the server has, such as `chats.read`. */
export type Method = keyof Methods;

/** A method that sends events before it answers, such as `turns.watch`. */
export type Stream = {
  [M in Method]: Methods[M] extends { readonly events: unknown } ? M : never;
}[Method];

export type Params<M extends Method> = Methods[M]["params"];

export type Result<M extends Method> = Methods[M]["result"];

export type Events<M extends Stream> = Methods[M]["events"];

/**
 * A connection to a server. What a method takes and answers is typed from the server's own schema,
 * and a reply isn't checked against it here: the server made the reply from the Go types the schema
 * describes, so a check could only fail a client for being older or newer than its server. A newer
 * server may send fields these types don't name, and they are left alone.
 */
export interface Server {
  /** Calls a method and resolves with its result. */
  call<M extends Method>(method: M, params: Params<M>, options?: CallOptions): Promise<Result<M>>;
  /** Calls a stream and yields its events. Leaving the loop cancels the call. */
  watch<M extends Stream>(
    method: M,
    params: Params<M>,
    options?: CallOptions,
  ): AsyncIterable<Events<M>>;
  /** Ends every call still running with `unavailable`, then closes the socket. */
  close(): void;
}

interface Pending {
  readonly event: (event: unknown) => void;
  readonly done: (result: unknown) => void;
  readonly failed: (error: unknown) => void;
}

const OPEN = 1;
const TAG_CANCEL = 2;
const TAG_EVENT = 3;
const TAG_RESPONSE = 4;
const TAG_ERROR = 5;
const TAG_RESPONSE_EMPTY = 6;
const TAG_REQUEST_DEF = 7;
const TAG_REQUEST_REF = 8;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const WRITE_BUF_SIZE = 65_536;

function trustServerType<T>(_witness: T | undefined, _value: unknown): asserts _value is T {}

function writeVarint(buf: Uint8Array, offset: number, value: number): number {
  let v = value;

  while (v >= 0x80) {
    buf[offset] = (v & 0x7f) | 0x80;
    offset += 1;
    v = Math.floor(v / 128);
  }

  buf[offset] = v;

  return offset + 1;
}

function readVarint(buf: Uint8Array, offset: number): readonly [number, number] | undefined {
  let value = 0;
  let mult = 1;

  for (let i = offset; i < buf.length && i < offset + 10; i += 1) {
    const byte = buf[i];

    if (byte === undefined) return undefined;
    value += (byte & 0x7f) * mult;
    if ((byte & 0x80) === 0) return [value, i + 1];
    mult *= 128;
  }

  return undefined;
}

function asBytes(data: unknown): Uint8Array | undefined {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }

  return undefined;
}

function wireErrorCode(byte: number): ServerErrorCode {
  return errorCodes[byte - 1] ?? "internal";
}

function parseErrorCode(value: unknown): ServerErrorCode {
  for (const code of errorCodes) {
    if (value === code) return code;
  }

  return "internal";
}

function prop(obj: object, key: string): unknown {
  return key in obj ? Object.getOwnPropertyDescriptor(obj, key)?.value : undefined;
}

/**
 * Speaks `/api/control` over a socket using compact binary control frames with dynamic method slot
 * interning on real WebSockets, falling back to JSON text frames for string-only mock sockets.
 */
export function connect(socket: ServerSocket): Server {
  const pending = new Map<number, Pending>();
  const methodSlots = new Map<string, number>();
  const writeBuf = new Uint8Array(WRITE_BUF_SIZE);
  const opened = Promise.withResolvers<void>();
  const useBinary = "binaryType" in socket;
  let next = 0;
  let closed = false;

  if (useBinary) socket.binaryType = "arraybuffer";

  opened.promise.catch(() => undefined);

  if (socket.readyState === OPEN) opened.resolve();
  socket.addEventListener("open", () => opened.resolve());

  const lost = new ServerError("unavailable", "The connection to the server closed.");

  const shut = (): void => {
    if (closed) return;
    closed = true;
    opened.reject(lost);

    for (const call of pending.values()) call.failed(lost);
    pending.clear();
  };

  socket.addEventListener("close", shut);

  const handleBinary = (bytes: Uint8Array): void => {
    if (bytes.length < 2) return;
    const tag = bytes[0];
    const parsed = readVarint(bytes, 1);

    if (parsed === undefined) return;
    const [id, pos] = parsed;
    const call = pending.get(id);

    if (call === undefined) return;

    if (tag === TAG_EVENT) {
      try {
        call.event(JSON.parse(decoder.decode(bytes.subarray(pos))));
      } catch {
        return;
      }

      return;
    }

    pending.delete(id);

    if (tag === TAG_RESPONSE_EMPTY) {
      call.done({});

      return;
    }

    if (tag === TAG_RESPONSE) {
      try {
        call.done(JSON.parse(decoder.decode(bytes.subarray(pos))));
      } catch (error) {
        call.failed(error);
      }

      return;
    }

    if (tag === TAG_ERROR && pos < bytes.length) {
      call.failed(
        new ServerError(wireErrorCode(bytes[pos] ?? 0), decoder.decode(bytes.subarray(pos + 1))),
      );

      return;
    }

    call.failed(new ServerError("internal", `The server sent a frame this client can't read.`));
  };

  const handleText = (raw: string): void => {
    let frame: unknown;

    try {
      frame = JSON.parse(raw);
    } catch {
      return;
    }

    if (typeof frame !== "object" || frame === null) return;
    const id = Number(prop(frame, "id"));

    if (!Number.isInteger(id)) return;
    const call = pending.get(id);

    if (call === undefined) return;

    const kind = prop(frame, "type");

    if (kind === "event") {
      call.event(prop(frame, "event"));

      return;
    }

    if (kind !== "response") return;
    pending.delete(id);

    const err = prop(frame, "error");

    if (typeof err === "object" && err !== null) {
      const code = parseErrorCode(prop(err, "code"));
      const rawMessage = prop(err, "message");
      const message = typeof rawMessage === "string" ? rawMessage : "";

      call.failed(new ServerError(code, message));

      return;
    }

    call.done(prop(frame, "result"));
  };

  socket.addEventListener("message", (message) => {
    if (typeof message.data === "string") {
      handleText(message.data);

      return;
    }

    const bytes = asBytes(message.data);

    if (bytes !== undefined) handleBinary(bytes);
  });

  const sendRequest = (id: number, method: string, params: object): void => {
    if (!useBinary) {
      socket.send(JSON.stringify({ type: "request", id: String(id), method, params }));

      return;
    }

    const json = JSON.stringify(params);
    const hasParams = json !== "{}";
    const existing = methodSlots.get(method);
    const define = existing === undefined;
    const slot = existing ?? methodSlots.size + 1;

    if (define) methodSlots.set(method, slot);

    const methodBytes = define ? encoder.encode(method) : undefined;
    const paramsBytes = hasParams ? encoder.encode(json) : undefined;
    const headerMax = 1 + 10 + 10 + (methodBytes ? 10 + methodBytes.length : 0);
    const totalMax = headerMax + (paramsBytes ? paramsBytes.length : 0);
    const out = totalMax <= WRITE_BUF_SIZE ? writeBuf : new Uint8Array(totalMax);

    let off = 0;

    out[off] = define ? TAG_REQUEST_DEF : TAG_REQUEST_REF;
    off = writeVarint(out, off + 1, id);
    off = writeVarint(out, off, slot);

    if (methodBytes !== undefined) {
      off = writeVarint(out, off, methodBytes.length);
      out.set(methodBytes, off);
      off += methodBytes.length;
    }

    if (paramsBytes !== undefined) {
      out.set(paramsBytes, off);
      off += paramsBytes.length;
    }

    socket.send(out === writeBuf ? out.slice(0, off) : out.subarray(0, off));
  };

  const sendCancel = (id: number): void => {
    if (!useBinary) {
      socket.send(JSON.stringify({ type: "cancel", id: String(id) }));

      return;
    }

    writeBuf[0] = TAG_CANCEL;
    const off = writeVarint(writeBuf, 1, id);

    socket.send(writeBuf.slice(0, off));
  };

  const start = (method: string, params: object, call: Pending): (() => void) => {
    if (closed) {
      call.failed(lost);

      return () => undefined;
    }

    next += 1;
    const id = next;
    pending.set(id, call);

    if (socket.readyState === OPEN) {
      sendRequest(id, method, params);
    } else {
      opened.promise.then(
        () => {
          if (pending.has(id)) sendRequest(id, method, params);
        },
        () => undefined,
      );
    }

    return () => {
      if (!pending.delete(id) || closed) return;
      if (socket.readyState === OPEN) {
        sendCancel(id);
      } else {
        opened.promise.then(
          () => {
            if (!closed) sendCancel(id);
          },
          () => undefined,
        );
      }
    };
  };

  const ask = (method: string, params: object, options?: CallOptions): Promise<unknown> => {
    const signal = options?.signal;

    if (signal?.aborted === true) return Promise.reject(signal.reason);
    const answered = Promise.withResolvers<unknown>();

    const cancel = start(method, params, {
      event: () => undefined,
      done: answered.resolve,
      failed: answered.reject,
    });

    const abort = (): void => {
      cancel();
      answered.reject(signal?.reason);
    };

    signal?.addEventListener("abort", abort, { once: true });

    return answered.promise.finally(() => signal?.removeEventListener("abort", abort));
  };

  async function* follow(method: string, params: object, options?: CallOptions): AsyncGenerator {
    const events: unknown[] = [];
    let ended: { readonly error?: unknown } | undefined;
    let wake = Promise.withResolvers<void>();

    const settle = (end?: { readonly error?: unknown }): void => {
      ended ??= end;
      wake.resolve();
    };

    const cancel = start(method, params, {
      event(event) {
        events.push(event);
        settle();
      },
      done: () => settle({}),
      failed: (error) => settle({ error }),
    });

    const abort = (): void => settle({});

    if (options?.signal?.aborted === true) abort();
    options?.signal?.addEventListener("abort", abort, { once: true });

    try {
      for (;;) {
        await wake.promise;
        wake = Promise.withResolvers<void>();

        while (events.length > 0) yield* events.splice(0);

        if (ended === undefined) continue;

        if ("error" in ended) throw ended.error;

        return;
      }
    } finally {
      options?.signal?.removeEventListener("abort", abort);
      cancel();
    }
  }

  return {
    async call<M extends Method>(method: M, params: Params<M>, options?: CallOptions) {
      const result = await ask(method, params, options);

      trustServerType<Result<M>>(undefined, result);

      return result;
    },

    async *watch<M extends Stream>(method: M, params: Params<M>, options?: CallOptions) {
      for await (const event of follow(method, params, options)) {
        trustServerType<Events<M>>(undefined, event);

        yield event;
      }
    },

    close() {
      shut();
      socket.close();
    },
  };
}
