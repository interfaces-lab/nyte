import { open } from "@nyte-ai/sdk/connect";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ServerSocket } from "@nyte-ai/sdk/server";
import { markPerf } from "../lib/perf.ts";

export interface FeedRegistry {
  readonly connection: Connection;
  readonly openFeeds: () => readonly string[];
  readonly openFeedCount: () => number;
  trackFeed(name: string): () => void;
  close(): void;
}

export interface FeedsDebugBridge {
  count(): number;
  list(): readonly string[];
}

declare global {
  interface Window {
    __nyteFeeds?: FeedsDebugBridge;
  }
}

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

export function createFeedRegistry(connection: Connection): FeedRegistry {
  const activeFeeds = new Map<number, string>();
  let nextId = 0;
  let connectedMarked = false;

  const checkConnected = (): void => {
    if (connectedMarked || connection.state.get().kind !== "open") return;
    connectedMarked = true;
    markPerf("nyte:connected");
  };

  checkConnected();
  const unsubscribeState = connection.state.subscribe(checkConnected);

  const openFeeds = (): readonly string[] => [...activeFeeds.values()];
  const openFeedCount = (): number => activeFeeds.size;

  if (typeof window !== "undefined") {
    window.__nyteFeeds = {
      count: openFeedCount,
      list: openFeeds,
    };
  }

  return {
    connection,
    openFeeds,
    openFeedCount,
    trackFeed(name: string): () => void {
      nextId += 1;
      const id = nextId;
      let released = false;

      activeFeeds.set(id, name);

      return () => {
        if (released) return;
        released = true;
        activeFeeds.delete(id);
      };
    },
    close(): void {
      unsubscribeState();
      activeFeeds.clear();
      connection.close();
    },
  };
}

export function createClientConnection(wsUrl?: string): FeedRegistry {
  const url = wsUrl ?? resolveControlUrl();
  const connection = open(() => dialBrowserSocket(url));

  return createFeedRegistry(connection);
}
