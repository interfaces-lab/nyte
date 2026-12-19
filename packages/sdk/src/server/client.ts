import { errorCodes } from "./api.gen.ts";
import { readFrame } from "./frames.ts";
import type {
  Frame,
  FrameCancel,
  FrameEvent,
  FrameRequest,
  FrameResponse,
  Methods,
  Services,
} from "./api.gen.ts";
import { applyPatch } from "./patch.ts";

export type * from "./api.gen.ts";
export type * from "./extensions.ts";
export { errorCodes, methods, schemaHash } from "./api.gen.ts";
export { extensionHost } from "./extensions.ts";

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
  readonly signal?: AbortSignal;
}

export type Method = keyof Methods;
export type Stream = {
  [M in Method]: Methods[M] extends { readonly events: unknown } ? M : never;
}[Method];
export type Params<M extends Method> = Methods[M]["params"];
export type Result<M extends Method> = Methods[M]["result"];
export type Events<M extends Stream> = Methods[M]["events"];

export interface Server {
  call<M extends Method>(method: M, params: Params<M>, options?: CallOptions): Promise<Result<M>>;
  watch<M extends Stream>(
    method: M,
    params: Params<M>,
    options?: CallOptions,
  ): AsyncIterable<Events<M>, Result<M> | undefined>;
  readonly closed: Promise<void>;
  close(): void;
}

/**
 * Reads a watch once. It resolves to the stream's first event and then cancels the watch. It
 * throws an `unknown` {@linkcode ServerError} when the stream ends before its first event, and the
 * signal's reason when `options.signal` aborts first.
 */
export async function first<M extends Stream>(
  server: Pick<Server, "watch">,
  method: M,
  params: Params<M>,
  options?: CallOptions,
): Promise<Events<M>> {
  for await (const event of server.watch(method, params, options)) return event;
  options?.signal?.throwIfAborted();
  throw new ServerError("unknown", `${method} ended before its first event`);
}

export interface Answering<E> {
  readonly signal: AbortSignal;
  readonly server: Server;
  readonly emit: (event: E) => void;
}

export type Service = keyof Services;
type Callback<C> = C extends { readonly params: infer P; readonly result: infer R }
  ? (
      params: P,
      answering: Answering<C extends { readonly events: infer E } ? E : never>,
    ) => Promise<R>
  : never;
export type ServiceHandlers<S extends Service> = {
  readonly [C in keyof Services[S]]: Callback<Services[S][C]>;
};
export type Serving = { readonly [S in Service]?: ServiceHandlers<S> };

interface Pending {
  readonly event?: (event: unknown, binary: boolean) => void;
  last?: unknown;
  readonly done: (result: unknown) => void;
  readonly failed: (error: unknown) => void;
}

type End =
  | { readonly kind: "done"; readonly result: unknown }
  | { readonly kind: "error"; readonly error: unknown }
  | { readonly kind: "aborted" };

const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 3;
const COMPACT_HEAD = 64;
const PATCH_ERROR_MESSAGE = "The server sent an event patch this client can't apply.";
const TAG = {
  request: 1,
  cancel: 2,
  event: 3,
  response: 4,
  error: 5,
  empty: 6,
  patch: 9,
  ack: 12,
  acks: 13,
} as const;

/**
 * Whether `cause` is the error a watch ends with when the server sent an event patch this client
 * can't apply. Watching again from a full event recovers from it.
 */
export function patchFailed(cause: unknown): boolean {
  return (
    cause instanceof ServerError &&
    cause.code === "internal" &&
    cause.message === PATCH_ERROR_MESSAGE
  );
}
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const scratch = new Uint8Array(4096);

function trustServerType<T>(_witness: T | undefined, _value: unknown): asserts _value is T {}

function writeVarint(buf: Uint8Array, off: number, v: number): number {
  while (v >= 0x80) {
    buf[off++] = (v & 0x7f) | 0x80;
    v = Math.floor(v / 128);
  }
  buf[off++] = v;
  return off;
}

function asBytes(data: unknown): Uint8Array | undefined {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (!ArrayBuffer.isView(data)) return undefined;
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

/**
 * Speaks the server's protocol over `socket`. Calls made while the socket is still connecting are
 * sent once it opens. With `serving`, the connection also answers the server's calls to those
 * services.
 *
 * A socket with `binaryType` speaks binary frames. A stream's later events may then come as
 * patches of the one before, and the client acknowledges each event as the reader takes it, so
 * the server doesn't send faster than the reader keeps up. Any other socket speaks JSON text.
 *
 * When the socket closes, every pending call fails with an `unavailable` {@linkcode ServerError}.
 * The returned server doesn't reconnect. `open` in `@nyte-ai/sdk/connect` does.
 */
export function connect(socket: ServerSocket, serving?: Serving): Server {
  const pending = new Map<number, Pending>();
  const answering = new Map<string, AbortController>();
  const opened = Promise.withResolvers<void>();
  const done = Promise.withResolvers<void>();
  const queued: (() => void)[] = [];
  const useBinary = "binaryType" in socket;
  const lost = new ServerError("unavailable", "The connection to the server closed.");
  let next = 0;
  let closed = false;
  // WARNING: A server from before December 16, 2026 closes the connection on a TagAck, so acks wait for its answer to TagAcks.
  let serverTakesAcks = false;

  if (useBinary) socket.binaryType = "arraybuffer";
  opened.promise.catch(() => undefined);

  const shut = (): void => {
    if (closed) return;
    closed = true;
    queued.length = 0;
    done.resolve();
    opened.reject(lost);
    for (const call of pending.values()) call.failed(lost);
    pending.clear();
    for (const call of answering.values()) call.abort(lost);
    answering.clear();
  };

  if (socket.readyState === OPEN) opened.resolve();
  else if (socket.readyState === CLOSED) shut();
  socket.addEventListener("open", () => {
    opened.resolve();
    if (queued.length === 0) return;
    const ready = queued.splice(0);
    for (let i = 0; i < ready.length; i++) ready[i]?.();
  });
  socket.addEventListener("close", shut);

  const send = (data: string | Uint8Array): void => {
    if (closed) return;
    try {
      if (socket.readyState !== OPEN) throw lost;
      socket.send(data);
    } catch {
      server.close();
    }
  };
  const sendFrame = (frame: Frame): void => send(JSON.stringify(frame));

  const parseJSON = (
    slice: Uint8Array,
    onOk: (value: unknown) => void,
    onErr?: (error: unknown) => void,
  ): void => {
    try {
      onOk(JSON.parse(decoder.decode(slice)));
    } catch (error) {
      onErr?.(error);
    }
  };

  const handleBinary = (bytes: Uint8Array): void => {
    const len = bytes.length;
    if (len < 2) return;
    if (bytes[0] === TAG.acks) {
      serverTakesAcks = true;
      return;
    }
    let id = 0;
    let pos = 1;
    const end = Math.min(len, 11);
    for (let mult = 1; ; mult *= 128) {
      if (pos >= end) return;
      const byte = bytes[pos++];
      if (byte === undefined) return;
      id += (byte & 0x7f) * mult;
      if ((byte & 0x80) === 0) break;
    }
    const call = pending.get(id);
    if (call === undefined) return;
    const tag = bytes[0];
    if (tag === TAG.event || tag === TAG.patch) {
      const deliver = call.event;
      if (deliver === undefined) return;
      let event: unknown;
      try {
        event = JSON.parse(decoder.decode(bytes.subarray(pos)));
        if (tag === TAG.patch) event = applyPatch(call.last, event);
      } catch {
        if (tag === TAG.event) return;
        cancel(id);
        return call.failed(new ServerError("internal", PATCH_ERROR_MESSAGE));
      }
      call.last = event;
      return deliver(event, true);
    }
    pending.delete(id);
    if (tag === TAG.empty) return call.done({});
    if (tag === TAG.response) return parseJSON(bytes.subarray(pos), call.done, call.failed);
    if (tag === TAG.error && pos < len) {
      const code = errorCodes[(bytes[pos] ?? 0) - 1] ?? "internal";
      return call.failed(new ServerError(code, decoder.decode(bytes.subarray(pos + 1))));
    }
    call.failed(new ServerError("internal", "The server sent a frame this client can't read."));
  };

  const called = async (frame: FrameRequest | FrameCancel): Promise<void> => {
    const { id } = frame;
    if (frame.type === "cancel") {
      answering.get(id)?.abort(new ServerError("canceled", "The server canceled the call."));
      return;
    }
    const { method } = frame;
    const group = Object.values(serving ?? {}).find(
      (e) => e !== undefined && Object.hasOwn(e, method),
    );
    const handler: unknown = group
      ? Object.getOwnPropertyDescriptor(group, method)?.value
      : undefined;
    const stop = new AbortController();

    answering.set(id, stop);
    try {
      if (typeof handler !== "function") throw new Error(`This connection answers no ${method}.`);
      const result: unknown = await handler(frame.params ?? {}, {
        signal: stop.signal,
        server,
        emit: (event: FrameEvent["event"]) => sendFrame({ id, type: "event", event }),
      });
      trustServerType<FrameResponse["result"]>(undefined, result);
      sendFrame({ id, type: "response", result: result ?? {} });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendFrame({ id, type: "response", error: { code: "internal", message } });
    } finally {
      answering.delete(id);
    }
  };

  const handleText = (raw: string): void => {
    let frame: Frame | undefined;
    try {
      frame = readFrame(JSON.parse(raw));
    } catch {
      return;
    }
    if (frame === undefined) return;
    switch (frame.type) {
      case "request":
      case "cancel":
        return void called(frame);
      case "event":
        return pending.get(Number(frame.id))?.event?.(frame.event, false);
      case "response": {
        const id = Number(frame.id);
        const call = pending.get(id);
        if (call === undefined) return;
        pending.delete(id);
        const { error } = frame;
        if (error === undefined) return call.done(frame.result);
        return call.failed(new ServerError(error.code, error.message));
      }
      default:
        return frame satisfies never;
    }
  };

  socket.addEventListener("message", ({ data }) => {
    if (typeof data === "string") return handleText(data);
    const bytes = asBytes(data);
    if (bytes) handleBinary(bytes);
  });

  const sendRequest = (id: number, method: string, params: object): void => {
    if (!useBinary) {
      trustServerType<FrameRequest["params"]>(undefined, params);
      return sendFrame({ type: "request", id: String(id), method, params });
    }
    const json = JSON.stringify(params);
    const hasParams = json !== "{}";
    const maxBytes = 21 + method.length * 3 + (hasParams ? json.length * 3 : 0);
    const buf = maxBytes <= scratch.length ? scratch : new Uint8Array(maxBytes);
    buf[0] = TAG.request;
    let off = writeVarint(buf, 1, id);
    const mBytes = encoder.encode(method);
    off = writeVarint(buf, off, mBytes.length);
    buf.set(mBytes, off);
    off += mBytes.length;
    if (hasParams) off += encoder.encodeInto(json, buf.subarray(off)).written;
    send(buf === scratch ? buf.slice(0, off) : buf.subarray(0, off));
  };

  const sendAck = (id: number): void => {
    if (!serverTakesAcks || closed || socket.readyState !== OPEN || !pending.has(id)) return;
    scratch[0] = TAG.ack;
    send(scratch.slice(0, writeVarint(scratch, 1, id)));
  };

  if (useBinary) {
    const askForAcks = (): void => send(Uint8Array.of(TAG.acks, 0));
    if (socket.readyState === OPEN) askForAcks();
    else if (socket.readyState === CONNECTING) queued.push(askForAcks);
  }

  const cancel = (id: number): void => {
    if (!pending.delete(id) || socket.readyState === CONNECTING) return;
    if (!useBinary) return sendFrame({ type: "cancel", id: String(id) });
    scratch[0] = TAG.cancel;
    send(scratch.slice(0, writeVarint(scratch, 1, id)));
  };

  const start = (method: string, params: object, call: Pending): number => {
    if (closed) {
      call.failed(lost);
      return 0;
    }
    const id = (next += 1);
    pending.set(id, call);
    if (socket.readyState !== CONNECTING) sendRequest(id, method, params);
    else {
      queued.push(() => {
        if (pending.has(id)) sendRequest(id, method, params);
      });
    }
    return id;
  };

  const server: Server = {
    async call<M extends Method>(method: M, params: Params<M>, options?: CallOptions) {
      const signal = options?.signal;
      if (signal?.aborted) throw signal.reason;
      const answered = Promise.withResolvers<unknown>();
      const id = start(method, params, { done: answered.resolve, failed: answered.reject });
      const abort = signal
        ? (): void => {
            cancel(id);
            answered.reject(signal.reason);
          }
        : undefined;
      if (abort) signal?.addEventListener("abort", abort, { once: true });
      try {
        const result = await answered.promise;
        trustServerType<Result<M>>(undefined, result);
        return result;
      } finally {
        if (abort) signal?.removeEventListener("abort", abort);
      }
    },

    async *watch<M extends Stream>(method: M, params: Params<M>, options?: CallOptions) {
      const signal = options?.signal;
      if (signal?.aborted) return undefined;
      const events: unknown[] = [];
      const ackable: boolean[] = [];
      let head = 0;
      let ended: End | undefined;
      let wake: (() => void) | undefined;
      const notify = (): void => {
        const resume = wake;
        if (resume === undefined) return;
        wake = undefined;
        resume();
      };
      const settle = (end: End): void => {
        ended ??= end;
        notify();
      };
      const id = start(method, params, {
        event: (e, binary) => {
          events.push(e);
          ackable.push(binary);
          notify();
        },
        done: (result) => settle({ kind: "done", result }),
        failed: (error) => settle({ kind: "error", error }),
      });
      const abort = signal ? (): void => settle({ kind: "aborted" }) : undefined;
      if (abort) signal?.addEventListener("abort", abort, { once: true });

      try {
        for (;;) {
          if (ended?.kind === "aborted") return undefined;
          if (ended?.kind === "error" && ended.error === lost) throw lost;
          if (head === events.length) {
            if (ended !== undefined) {
              if (ended.kind === "error") throw ended.error;
              trustServerType<Result<M>>(undefined, ended.result);
              return ended.result;
            }
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
            continue;
          }
          const event = events[head];
          const needsAck = ackable[head] ?? false;
          events[head] = undefined;
          ackable[head] = false;
          head += 1;
          if (head === events.length) {
            events.length = 0;
            ackable.length = 0;
            head = 0;
          } else if (head >= COMPACT_HEAD && head * 2 >= events.length) {
            events.copyWithin(0, head);
            events.length -= head;
            ackable.copyWithin(0, head);
            ackable.length -= head;
            head = 0;
          }
          if (needsAck && ended === undefined) sendAck(id);
          trustServerType<Events<M>>(undefined, event);
          yield event;
        }
      } finally {
        if (abort) signal?.removeEventListener("abort", abort);
        cancel(id);
      }
    },

    closed: done.promise,
    close() {
      shut();
      socket.close();
    },
  };

  return server;
}
