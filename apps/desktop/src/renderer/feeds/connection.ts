import { open } from "@nyte-ai/sdk/connect";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ServerSocket } from "@nyte-ai/sdk/server";
import { drawCanvasOutOfSight } from "../canvas/canvas-measure.ts";
import { previewCanvas } from "../canvas/canvas-preview.ts";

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

export function createClientConnection(): Connection {
  const override = new URLSearchParams(location.search).get("ws");
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const url =
    override !== null && override.length > 0
      ? override
      : `${protocol}//${location.host}/api/control`;
  return open(
    (serve = []) =>
      dialBrowserSocket(
        serve.length === 0
          ? url
          : `${url}${url.includes("?") ? "&" : "?"}${serve.map((name) => `serve=${encodeURIComponent(name)}`).join("&")}`,
      ),
    {
      serving: {
        canvas: {
          "canvas.render": (params, { signal }) => drawCanvasOutOfSight(params, signal),
          "canvas.preview": (params, { signal }) => previewCanvas(params, signal),
        },
      },
    },
  );
}
