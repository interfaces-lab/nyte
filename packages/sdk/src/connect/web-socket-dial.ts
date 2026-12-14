import type { ServerSocket } from "../server/client.ts";
import type { Dial } from "./connection.ts";

/** What a socket's `close` event carries, as a WebSocket's `CloseEvent` does. */
interface Closed {
  readonly code?: number;
  readonly reason?: string;
}

/**
 * The part of a WebSocket {@linkcode webSocketDial} uses. A browser's, React Native's and Node's
 * global `WebSocket` all fit, and so does an app's own socket that behaves like one.
 *
 * @see {@linkcode WebSocketDialOptions.create}
 */
export interface WebSocketLike {
  /** `0` connecting, `1` open, `2` closing, `3` closed, as the WebSocket standard numbers them. */
  readonly readyState: number;
  /** How binary frames arrive; the connection asks for `"arraybuffer"`. */
  binaryType: string;
  /** Sends one frame. */
  send(data: string | Uint8Array<ArrayBuffer>): void;
  /** Closes the socket; it says so with a `close` event. */
  close(): void;
  /** Listens for the socket opening. */
  addEventListener(type: "open", listener: () => void): void;
  /** Listens for the socket closing; `reason` says why, when the socket knows. */
  addEventListener(type: "close", listener: (event: Closed) => void): void;
  /** Listens for frames from the server. */
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
}

/**
 * How {@linkcode webSocketDial} makes its sockets.
 *
 * @see {@linkcode webSocketDial}
 */
export interface WebSocketDialOptions {
  /**
   * Makes the socket for a URL, such as a socket that reaches the server through a tailnet.
   *
   * @default (url) => new WebSocket(url)
   */
  readonly create?: (url: string) => WebSocketLike;
}

function serverSocket(socket: WebSocketLike): ServerSocket {
  function addEventListener(type: "open", listener: () => void): void;
  function addEventListener(type: "close", listener: (event: Closed) => void): void;
  function addEventListener(
    type: "message",
    listener: (event: { readonly data: unknown }) => void,
  ): void;
  function addEventListener(
    type: "open" | "close" | "message",
    listener: (event: { readonly data: unknown } & Closed) => void,
  ): void {
    if (type === "message") {
      socket.addEventListener("message", (event) => listener(event));
    } else if (type === "close") {
      socket.addEventListener("close", ({ code, reason }) =>
        listener({ data: undefined, code, reason }),
      );
    } else {
      socket.addEventListener("open", () => listener({ data: undefined }));
    }
  }

  return {
    get readyState() {
      return socket.readyState;
    },
    get binaryType() {
      return socket.binaryType;
    },
    set binaryType(value: string) {
      if (value === "arraybuffer" || value === "blob") {
        socket.binaryType = value;
      }
    },
    send(data) {
      if (typeof data === "string") {
        socket.send(data);
      } else if (data.buffer instanceof ArrayBuffer) {
        socket.send(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      } else {
        socket.send(new Uint8Array(data));
      }
    },
    close() {
      socket.close();
    },
    addEventListener,
  };
}

/**
 * A {@linkcode Dial} to the server's control socket over WebSockets. Each dial makes a new socket
 * to `url`; when the connection serves services, their names go in the query as `serve=`, and
 * `patch=1` asks the server to send later events of a stream as patches of the one before.
 *
 * @param url The control socket's address, such as `wss://host.tailnet.ts.net/api/control`.
 * @example
 * ```ts
 * const connection = open(webSocketDial("wss://studio.tailnet.ts.net/api/control"));
 * ```
 */
export function webSocketDial(url: string, options: WebSocketDialOptions = {}): Dial {
  const create = options.create ?? ((address: string) => new WebSocket(address));

  return (serve = []) => {
    const query = [...serve.map((name) => `serve=${encodeURIComponent(name)}`), "patch=1"];
    return serverSocket(create(`${url}${url.includes("?") ? "&" : "?"}${query.join("&")}`));
  };
}
