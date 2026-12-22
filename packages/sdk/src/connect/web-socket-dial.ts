import type { ServerSocket } from "../server/client.ts";
import type { Dial } from "./connection.ts";

interface Closed {
  readonly code?: number;
  readonly reason?: string;
}

export interface WebSocketLike {
  readonly readyState: number;
  binaryType: string;
  send(data: string | Uint8Array<ArrayBuffer>): void;
  close(): void;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "close", listener: (event: Closed) => void): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
}

export interface WebSocketDialOptions {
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

export function webSocketDial(url: string, options: WebSocketDialOptions = {}): Dial {
  const create = options.create ?? ((address: string) => new WebSocket(address));

  return (serve = []) => {
    const query = serve.map((name) => `serve=${encodeURIComponent(name)}`).join("&");
    return serverSocket(
      create(query === "" ? url : `${url}${url.includes("?") ? "&" : "?"}${query}`),
    );
  };
}
