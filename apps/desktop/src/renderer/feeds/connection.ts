import { open } from "@nyte-ai/sdk/connect";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ServerSocket } from "@nyte-ai/sdk/server";

interface LocationLike {
  readonly protocol: string;
  readonly host: string;
  readonly search: string;
}

export function resolveControlUrl(loc?: LocationLike): string {
  const source = loc ?? (typeof location !== "undefined" ? location : undefined);
  if (source === undefined) return "ws://127.0.0.1/api/control";

  const override = new URLSearchParams(source.search).get("ws");
  if (override !== null && override.length > 0) return override;

  const protocol = source.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${source.host}/api/control`;
}

function dialBrowserSocket(url: string): ServerSocket {
  const socket = new WebSocket(url);

  function addEventListener(type: "open", listener: () => void): void;
  function addEventListener(type: "close", listener: () => void): void;
  function addEventListener(
    type: "message",
    listener: (event: { readonly data: unknown }) => void,
  ): void;
  function addEventListener(
    type: "open" | "close" | "message",
    listener: (() => void) | ((event: { readonly data: unknown }) => void),
  ): void {
    if (type === "message") {
      socket.addEventListener("message", (event) => listener(event));
    } else {
      socket.addEventListener(type, () => listener({ data: undefined }));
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

export function createClientConnection(wsUrl?: string): Connection {
  const url = wsUrl ?? resolveControlUrl();
  return open(() => dialBrowserSocket(url));
}
