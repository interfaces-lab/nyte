import { decodeError, isJsonObject, parseJson, SdkError } from "@nyte-ai/schema";
import type { Json, RequestOptions, SdkErrorCode } from "@nyte-ai/schema";
import { createBinaryDecoder, createBinaryEncoder } from "./binary.ts";
import type { DecodedControlFrame } from "./binary.ts";
import { hostAnswer } from "./errors.ts";

export interface WireSocket {
  binaryType: string;
  send(data: string | Uint8Array<ArrayBuffer>): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
  addEventListener(
    type: "close",
    listener: (event: { readonly code: number; readonly reason: string }) => void,
  ): void;
  addEventListener(type: "error", listener: () => void): void;
}

export type OpenWireSocket = (url: string, protocol: string) => WireSocket;

export interface ControlWelcome {
  readonly revision: number;
  readonly clientId: string;
  readonly reconnectToken: string;
  readonly resumed: boolean;
  readonly maxMessageBytes: number;
}

export interface ControlEvent {
  readonly seq: number;
  readonly payload?: Json;
  readonly runtime?: Json;
  readonly tailscale?: Json;
}

export interface ControlClient {
  readonly welcome: ControlWelcome;
  /** Rejects with the signal's reason, and forgets the request, once `options.signal` aborts. */
  request(method: string, payload?: Json, options?: RequestOptions): Promise<Json>;
  heard(): number;
  onEvent(listener: (event: ControlEvent) => void): () => void;
  readonly closed: Promise<{ readonly code: number; readonly reason: string }>;
  /** Closes the socket and fails every pending request with `error` at once, since a socket that went quiet may never report its close. */
  close(error?: SdkError): void;
}

const CONTROL_PATH = "/api/control";

const CONTROL_SUBPROTOCOL = "nyte.control.v1";

const REVISION = 1;

const HELLO_MS = 10_000;

const CLOSE_CODES: Readonly<Record<number, SdkErrorCode>> = {
  4001: "not_supported",
  4403: "denied",
};

const SERVER_CODES: Readonly<Record<string, SdkErrorCode>> = {
  bad_request: "invalid",
  unknown_method: "unknown",
  not_found: "unknown",
  not_attached: "denied",
  unsupported: "not_supported",
  internal: "internal",
};

export async function openControl(options: {
  readonly url: string;
  readonly socket?: OpenWireSocket;
  readonly reconnectToken?: string;
}): Promise<ControlClient> {
  const open = options.socket ?? globalSocket;
  const socket = open(wireUrl(options.url, CONTROL_PATH), CONTROL_SUBPROTOCOL);
  socket.binaryType = "arraybuffer";
  const waiting = new Map<string, PromiseWithResolvers<Json>>();
  const listeners = new Set<(event: ControlEvent) => void>();
  const greeted = Promise.withResolvers<ControlWelcome>();
  const ended = Promise.withResolvers<{ readonly code: number; readonly reason: string }>();
  const fragmentTexts: string[] = [];
  const binaryEncoder = createBinaryEncoder();
  const binaryDecoder = createBinaryDecoder();
  let binaryMode = false;
  let next = 0;
  let lost: SdkError | null = null;
  let heard = performance.now();

  const timer = setTimeout(() => {
    greeted.reject(new SdkError("unavailable", "The server didn't welcome this client."));
    socket.close();
  }, HELLO_MS);

  socket.addEventListener("open", () =>
    socket.send(
      JSON.stringify({
        type: "hello",
        min_revision: REVISION,
        max_revision: REVISION,
        binary: 1,
        ...(options.reconnectToken === undefined
          ? {}
          : { reconnect_token: options.reconnectToken }),
      }),
    ),
  );

  const deliverBinary = (frame: DecodedControlFrame): void => {
    if (frame.kind === "batch") {
      for (const child of frame.frames) deliverBinary(child);

      return;
    }

    if (frame.kind === "event") {
      const delivered: ControlEvent = {
        seq: frame.seq,
        ...(frame.payload === undefined ? {} : { payload: frame.payload }),
        ...(frame.runtime === undefined ? {} : { runtime: frame.runtime }),
        ...(frame.tailscale === undefined ? {} : { tailscale: frame.tailscale }),
      };

      for (const listener of listeners) listener(delivered);

      return;
    }

    const pending = waiting.get(frame.id);
    waiting.delete(frame.id);

    if (frame.kind === "response") pending?.resolve(frame.payload);
    else pending?.reject(controlError(frame.error));
  };

  const receive = (message: Json): void => {
    if (!isJsonObject(message)) return;

    if (message.type === "welcome") {
      clearTimeout(timer);
      binaryMode = message.binary === 1 || message.binary === true;
      greeted.resolve({
        revision: Number(message.revision),
        clientId: typeof message.client_id === "string" ? message.client_id : "",
        reconnectToken: typeof message.reconnect_token === "string" ? message.reconnect_token : "",
        resumed: message.resumed === true,
        maxMessageBytes:
          typeof message.max_message_bytes === "number"
            ? message.max_message_bytes
            : Number.POSITIVE_INFINITY,
      });

      return;
    }

    if (message.type === "event") {
      const delivered: ControlEvent = {
        seq: Number(message.seq),
        ...(message.payload === undefined ? {} : { payload: message.payload }),
        ...(message.runtime === undefined ? {} : { runtime: message.runtime }),
        ...(message.tailscale === undefined ? {} : { tailscale: message.tailscale }),
      };

      for (const listener of listeners) listener(delivered);

      return;
    }

    if (message.type !== "response" || typeof message.id !== "string") return;
    const pending = waiting.get(message.id);
    waiting.delete(message.id);

    if (message.error === undefined) pending?.resolve(message.payload ?? null);
    else pending?.reject(controlError(message.error));
  };

  socket.addEventListener("message", (event) => {
    heard = performance.now();

    if (event.data instanceof ArrayBuffer || event.data instanceof Uint8Array) {
      const bytes = event.data instanceof Uint8Array ? event.data : new Uint8Array(event.data);
      const decoded = binaryDecoder.decode(bytes);

      if (decoded !== undefined) deliverBinary(decoded);

      return;
    }

    if (typeof event.data !== "string") return;
    const message = parseJson(event.data);

    if (!isJsonObject(message) || message.type !== "fragment") {
      receive(message);

      return;
    }

    if (typeof message.text === "string") fragmentTexts.push(message.text);

    if (message.last !== true) return;
    const joined = fragmentTexts.join("");
    fragmentTexts.length = 0;
    receive(parseJson(joined));
  });

  const end = (error: SdkError, closed: { readonly code: number; readonly reason: string }) => {
    if (lost !== null) return;
    clearTimeout(timer);
    lost = error;
    greeted.reject(lost);

    for (const pending of waiting.values()) pending.reject(lost);
    waiting.clear();
    ended.resolve(closed);
  };

  socket.addEventListener("close", (event) => {
    const code = CLOSE_CODES[event.code] ?? "unavailable";

    end(
      new SdkError(
        code,
        event.reason === "" ? `The server closed control (${event.code}).` : event.reason,
        { retry: code === "unavailable" },
      ),
      { code: event.code, reason: event.reason },
    );
  });

  socket.addEventListener("error", () => socket.close());

  const welcome = await greeted.promise;

  return {
    welcome,
    request(method, payload, options) {
      if (lost !== null) return Promise.reject(lost);
      const signal = options?.signal;

      if (signal?.aborted === true) return Promise.reject(signal.reason);
      next += 1;
      const numericId = next;
      const id = String(numericId);
      const limit = welcome.maxMessageBytes;
      let wire: string | Uint8Array<ArrayBuffer>;
      let bytes = 0;

      if (binaryMode) {
        const frame = binaryEncoder.encodeRequest(numericId, method, payload);
        wire = frame;
        bytes = frame.byteLength;
      } else {
        const text = JSON.stringify({
          type: "request",
          id,
          method,
          ...(payload === undefined ? {} : { payload }),
        });

        wire = text;
        bytes = text.length * 3 > limit ? new TextEncoder().encode(text).byteLength : 0;
      }

      if (bytes > limit) {
        return Promise.reject(
          new SdkError(
            "invalid",
            `The ${method} request is too large: ${bytes} bytes, over the server's limit of ${limit}.`,
          ),
        );
      }
      const pending = Promise.withResolvers<Json>();
      waiting.set(id, pending);
      socket.send(wire);

      if (signal === undefined) return pending.promise;

      const abandon = (): void => {
        if (waiting.delete(id)) pending.reject(signal.reason);
      };

      signal.addEventListener("abort", abandon, { once: true });

      return pending.promise.finally(() => signal.removeEventListener("abort", abandon));
    },
    heard: () => heard,
    onEvent(listener) {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    closed: ended.promise,
    close(error) {
      end(error ?? new SdkError("unavailable", "This client closed control.", { retry: true }), {
        code: 1000,
        reason: "",
      });
      socket.close(1000, "");
    },
  };
}

export function wireUrl(base: string, path: string): string {
  const url = new URL(path, `${base.replace(/\/+$/, "")}/`);
  url.protocol = url.protocol === "https:" || url.protocol === "wss:" ? "wss:" : "ws:";

  return url.toString();
}

function controlError(error: Json): SdkError {
  if (!isJsonObject(error)) {
    return hostAnswer(new SdkError("internal", "The server failed without saying why."));
  }

  if (error.detail !== undefined) return hostAnswer(decodeError(error.detail));
  const message = typeof error.message === "string" ? error.message : "The server failed.";
  const code =
    typeof error.code === "string" ? (SERVER_CODES[error.code] ?? "internal") : "internal";

  return hostAnswer(new SdkError(code, message));
}

function globalSocket(url: string, protocol: string): WireSocket {
  const socket = new WebSocket(url, protocol);
  socket.binaryType = "arraybuffer";

  return socket;
}
