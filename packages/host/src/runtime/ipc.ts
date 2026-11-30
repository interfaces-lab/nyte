import { Buffer } from "node:buffer";
import type { Readable, Writable } from "node:stream";
import { encodeError, isJsonObject, readJson, SdkError } from "@nyte-ai/schema";
import type { Json } from "@nyte-ai/schema";

export type IpcMessage = {
  readonly id?: number;
  readonly method?: string;
  readonly params?: Json;
  readonly result?: Json;
  readonly error?: IpcError;
};

export type IpcError = {
  readonly code: string;
  readonly message: string;
  readonly detail: Json;
};

const MAX_FRAME = 256 * 1024 * 1024;

const INITIAL_BUFFER_BYTES = 16 * 1024;

const EMPTY_BUFFER = Buffer.alloc(0);

function isIpcMessage(value: Json | undefined): value is IpcMessage {
  if (!isJsonObject(value)) return false;
  const { id, method } = value;

  if (id !== undefined && (typeof id !== "number" || !Number.isInteger(id) || id < 1)) {
    return false;
  }

  return method === undefined || typeof method === "string";
}

export async function* readMessages(input: Readable): AsyncGenerator<IpcMessage> {
  let buffer: Buffer = EMPTY_BUFFER;
  let head = 0;
  let tail = 0;
  let owned = false;

  for await (const chunk of input) {
    const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const pieceLen = piece.byteLength;

    if (pieceLen === 0) continue;
    const pending = tail - head;

    if (pending === 0) {
      buffer = piece;
      head = 0;
      tail = pieceLen;
      owned = false;
    } else if (owned && buffer.byteLength - tail >= pieceLen) {
      piece.copy(buffer, tail);
      tail += pieceLen;
    } else if (owned && buffer.byteLength >= pending + pieceLen) {
      buffer.copy(buffer, 0, head, tail);
      piece.copy(buffer, pending);
      head = 0;
      tail = pending + pieceLen;
    } else {
      const needed = pending + pieceLen;
      let capacity = Math.max(INITIAL_BUFFER_BYTES, owned ? buffer.byteLength * 2 : needed);

      while (capacity < needed) capacity *= 2;
      const next = Buffer.allocUnsafe(capacity);
      buffer.copy(next, 0, head, tail);
      piece.copy(next, pending);
      buffer = next;
      head = 0;
      tail = needed;
      owned = true;
    }

    while (tail - head >= 4) {
      const length = buffer.readUInt32LE(head);

      if (length > MAX_FRAME) {
        throw new Error(`An IPC frame of ${length} bytes exceeds ${MAX_FRAME}.`);
      }

      const start = head + 4;

      if (tail - start < length) break;
      const value = readJson(buffer.toString("utf8", start, start + length));
      head = start + length;

      if (!isIpcMessage(value)) {
        throw new Error("The server sent an IPC frame that isn't a message.");
      }

      yield value;
    }

    if (head === tail) {
      head = 0;
      tail = 0;

      if (!owned) buffer = EMPTY_BUFFER;
    }
  }
}

export interface OutgoingMessage {
  readonly id?: number;
  readonly method?: string;
  readonly params?: unknown;
  readonly result?: unknown;
  readonly error?: IpcError;
}

export interface MessageWriter {
  write(message: OutgoingMessage): boolean;
  writeRaw(jsonText: string): boolean;
  drain(signal?: AbortSignal): Promise<void>;
}

export function createMessageWriter(output: Writable): MessageWriter {
  let draining: Promise<void> | null = null;

  const writeRaw = (text: string): boolean => {
    const byteLength = Buffer.byteLength(text, "utf8");

    if (byteLength > MAX_FRAME) {
      throw new SdkError(
        "unavailable",
        `A message of ${byteLength} bytes exceeds the server's IPC.`,
      );
    }

    const frame = Buffer.allocUnsafe(4 + byteLength);
    frame.writeUInt32LE(byteLength, 0);
    frame.write(text, 4, byteLength, "utf8");

    return output.write(frame);
  };

  const waitDrain = (): Promise<void> => {
    if (output.destroyed || output.writableEnded) return Promise.resolve();

    draining ??= new Promise<void>((resolve) => {
      const done = (): void => {
        draining = null;
        output.off("drain", done);
        output.off("close", done);
        output.off("error", done);
        resolve();
      };

      output.once("drain", done);
      output.once("close", done);
      output.once("error", done);
    });

    return draining;
  };

  return {
    write: (message) => writeRaw(JSON.stringify(message)),
    writeRaw,
    drain(signal) {
      if (signal?.aborted === true) return Promise.resolve();
      const pending = waitDrain();

      if (signal === undefined) return pending;

      return new Promise<void>((resolve) => {
        const onAbort = (): void => resolve();
        signal.addEventListener("abort", onAbort, { once: true });
        void pending.then(() => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        });
      });
    },
  };
}

export function messageWriter(output: Writable): (message: OutgoingMessage) => void {
  const writer = createMessageWriter(output);

  return (message) => {
    writer.write(message);
  };
}

export function ipcError(error: SdkError): IpcError {
  return { code: error.code, message: error.message, detail: encodeError(error) };
}

export type Incoming =
  | { readonly kind: "request"; readonly id: number; readonly message: IpcMessage }
  | { readonly kind: "reply"; readonly id: number; readonly message: IpcMessage }
  | { readonly kind: "notification"; readonly message: IpcMessage }
  | { readonly kind: "invalid" };

export function classifyMessage(message: IpcMessage): Incoming {
  const { id, method } = message;

  if (id !== undefined) {
    return method === undefined ? { kind: "reply", id, message } : { kind: "request", id, message };
  }

  return method === undefined ? { kind: "invalid" } : { kind: "notification", message };
}

export interface ReplyFailure {
  readonly code: string;
  readonly message: string;
}

export type ReplyOutcome =
  | { readonly ok: true; readonly result: Json }
  | { readonly ok: false; readonly failure: ReplyFailure };

export interface Requests {
  send(method: string, params: unknown, signal?: AbortSignal): Promise<ReplyOutcome>;
  settle(id: number, message: IpcMessage): void;
  close(reason: Error): void;
}

interface Waiting {
  readonly resolve: (outcome: ReplyOutcome) => void;
  readonly reject: (reason: unknown) => void;
  readonly release: () => void;
}

export function createRequests(writer: MessageWriter): Requests {
  const waiting = new Map<number, Waiting>();
  let next = 0;
  let closed: Error | null = null;

  return {
    send(method, params, signal) {
      if (closed !== null) return Promise.reject(closed);

      if (signal?.aborted === true) return Promise.reject(signal.reason);
      next += 1;
      const id = next;

      return new Promise<ReplyOutcome>((resolve, reject) => {
        const onAbort = (): void => {
          waiting.delete(id);
          reject(signal?.reason);
        };

        signal?.addEventListener("abort", onAbort, { once: true });
        waiting.set(id, {
          resolve,
          reject,
          release: () => signal?.removeEventListener("abort", onAbort),
        });
        writer.write({ id, method, params });
      });
    },

    settle(id, message) {
      const request = waiting.get(id);

      if (request === undefined) return;
      waiting.delete(id);
      request.release();
      const failure = replyFailure(message.error);

      if (failure !== undefined) {
        request.resolve({ ok: false, failure });

        return;
      }

      request.resolve({ ok: true, result: message.result ?? null });
    },

    close(reason) {
      closed = reason;

      for (const request of waiting.values()) {
        request.release();
        request.reject(reason);
      }

      waiting.clear();
    },
  };
}

function replyFailure(error: IpcError | undefined): ReplyFailure | undefined {
  if (error === undefined) return undefined;
  const value: Json = error;

  if (isJsonObject(value) && typeof value.code === "string" && typeof value.message === "string") {
    return { code: value.code, message: value.message };
  }

  return { code: "internal", message: "The server answered with an error the runtime can't read." };
}
