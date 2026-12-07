import type { WireSocket } from "@nyte-ai/sdk/client";

/** What a native tailnet socket says: binary messages arrive as `Uint8Array`, and a connection that ended without a close code closes with 1006. */
export interface TailnetSocketEvents {
  open(): void;
  message(event: { readonly data: string | Uint8Array }): void;
  close(event: { readonly code: number; readonly reason: string }): void;
}

/** The native socket's surface the SDK's wire needs. `TailnetSocket` of the nyte-tailscale module has it. */
export interface TailnetSocketLike {
  ready?(): void;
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

/**
 * A native tailnet socket as the SDK's wire reads one: a browser `WebSocket`'s events, with binary
 * messages as `ArrayBuffer`. A connection that fails says `error` and then `close`, as a browser's
 * does. `TailnetSocket.ready()` flushes buffered native events on a microtask after callers bind listeners.
 */
export function wireSocket(native: TailnetSocketLike): WireSocket {
  const listeners: { readonly [Type in keyof WireEvents]: Set<WireListener<Type>> } = {
    open: new Set(),
    message: new Set(),
    close: new Set(),
    error: new Set(),
  };
  let closed = false;

  function emit<Type extends keyof WireEvents>(type: Type, event: WireEvents[Type]): void {
    for (const listener of listeners[type]) listener(event);
  }

  native.addListener("open", () => {
    if (!closed) emit("open", undefined);
  });
  native.addListener("message", (event) => {
    if (closed) return;

    emit("message", {
      data: typeof event.data === "string" ? event.data : arrayBuffer(event.data),
    });
  });
  native.addListener("close", (event) => {
    if (closed) return;
    closed = true;

    if (event.code === 1006) emit("error", undefined);
    emit("close", { code: event.code, reason: event.reason });
  });

  if (native.ready !== undefined) {
    queueMicrotask(() => native.ready?.());
  }

  return {
    binaryType: "arraybuffer",
    send(data) {
      if (closed) return;

      if (typeof data === "string") native.sendText(data);
      else native.sendBytes(data);
    },
    close(code = 1000, reason = "") {
      if (closed) return;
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
