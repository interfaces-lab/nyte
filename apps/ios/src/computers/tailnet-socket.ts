/** What a native tailnet socket says: binary messages arrive as `Uint8Array`, and a connection that ended without a close code closes with 1006. */
export interface TailnetSocketEvents {
  open(): void;
  message(event: { readonly data: string | Uint8Array }): void;
  close(event: { readonly code: number; readonly reason: string }): void;
}

/** The native socket's surface. `TailnetSocket` of the nyte-tailscale module has it. */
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

/**
 * A socket to the host as the SDK reads one: `webSocketDial`'s `WebSocketLike`, a terminal's
 * `LaneSocket` and a `ServerSocket` all fit it. React Native's `WebSocket` fits it too.
 */
export interface HostSocket {
  readonly readyState: number;
  binaryType: string;
  send(data: string | Uint8Array): void;
  close(): void;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "close", listener: (event: { readonly code?: number }) => void): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
}

const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 3;

/**
 * A native tailnet socket as a {@link HostSocket}: binary messages arrive as `ArrayBuffer`, and
 * nothing is sent or heard after it closes. `ready()` flushes the events the native side buffered,
 * on a microtask, once the caller has added its listeners.
 */
export function tailnetSocket(native: TailnetSocketLike): HostSocket {
  const opens = new Set<() => void>();
  const messages = new Set<(event: { readonly data: unknown }) => void>();
  const closes = new Set<(event: { readonly code?: number }) => void>();
  let readyState = CONNECTING;

  native.addListener("open", () => {
    if (readyState !== CONNECTING) return;
    readyState = OPEN;
    for (const listener of opens) listener();
  });
  native.addListener("message", (event) => {
    if (readyState !== OPEN) return;
    const data = typeof event.data === "string" ? event.data : arrayBuffer(event.data);
    for (const listener of messages) listener({ data });
  });
  native.addListener("close", (event) => {
    if (readyState === CLOSED) return;
    readyState = CLOSED;
    for (const listener of closes) listener({ code: event.code });
  });

  if (native.ready !== undefined) queueMicrotask(() => native.ready?.());

  function addEventListener(type: "open", listener: () => void): void;
  function addEventListener(
    type: "close",
    listener: (event: { readonly code?: number }) => void,
  ): void;
  function addEventListener(
    type: "message",
    listener: (event: { readonly data: unknown }) => void,
  ): void;
  function addEventListener(
    type: "open" | "close" | "message",
    listener: (event: { readonly data: unknown; readonly code?: number }) => void,
  ): void {
    if (type === "open") opens.add(() => listener({ data: undefined }));
    else if (type === "close") closes.add((event) => listener({ data: undefined, ...event }));
    else messages.add(listener);
  }

  return {
    get readyState() {
      return readyState;
    },
    binaryType: "arraybuffer",
    send(data) {
      if (readyState !== OPEN) return;
      if (typeof data === "string") native.sendText(data);
      else native.sendBytes(data);
    },
    close() {
      if (readyState !== CLOSED) native.close(1000, "");
    },
    addEventListener,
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
