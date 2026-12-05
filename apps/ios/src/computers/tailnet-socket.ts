import type { WireSocket } from "@nyte-ai/sdk/client";

/** What a native tailnet socket says: binary messages arrive as `Uint8Array`, and a connection that ended without a close code closes with 1006. */
export interface TailnetSocketEvents {
  open(): void;
  message(event: { readonly data: string | Uint8Array }): void;
  close(event: { readonly code: number; readonly reason: string }): void;
}

/** The native socket's surface the SDK's wire needs. `TailnetSocket` of the nyte-tailscale module has it. */
export interface TailnetSocketLike {
  sendText(text: string): void;
  sendBytes(bytes: Uint8Array): void;
  close(code: number, reason: string): void;
  addListener<Event extends keyof TailnetSocketEvents>(
    event: Event,
    listener: TailnetSocketEvents[Event],
  ): unknown;
}

interface WireEvents {
  open: void;
  message: { readonly data: unknown };
  close: { readonly code: number; readonly reason: string };
  error: void;
}

type WireListener<Type extends keyof WireEvents> = (event: WireEvents[Type]) => void;

const NORMAL_CLOSURE = 1000;

const ABNORMAL_CLOSURE = 1006;

/**
 * A native tailnet socket as the SDK's wire reads one: a browser `WebSocket`'s events, with binary
 * messages as `ArrayBuffer`. A connection that fails says `error` and then `close`, as a browser's does.
 */
export function wireSocket(native: TailnetSocketLike): WireSocket {
  const listeners: { readonly [Type in keyof WireEvents]: Set<WireListener<Type>> } = {
    open: new Set(),
    message: new Set(),
    close: new Set(),
    error: new Set(),
  };

  function emit<Type extends keyof WireEvents>(type: Type, event: WireEvents[Type]): void {
    for (const listener of listeners[type]) listener(event);
  }

  native.addListener("open", () => emit("open", undefined));
  native.addListener("message", (event) =>
    emit("message", {
      data: typeof event.data === "string" ? event.data : arrayBuffer(event.data),
    }),
  );
  native.addListener("close", (event) => {
    if (event.code === ABNORMAL_CLOSURE) emit("error", undefined);
    emit("close", { code: event.code, reason: event.reason });
  });

  return {
    binaryType: "arraybuffer",
    send(data) {
      if (typeof data === "string") native.sendText(data);
      else native.sendBytes(data);
    },
    close(code = NORMAL_CLOSURE, reason = "") {
      native.close(code, reason);
    },
    addEventListener<Type extends keyof WireEvents>(type: Type, listener: WireListener<Type>) {
      listeners[type].add(listener);
    },
  };
}

function arrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = bytes.buffer;

  return buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === buffer.byteLength
    ? buffer
    : bytes.slice().buffer;
}
