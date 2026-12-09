export const HOST_PORT_ORIGIN = "http://127.0.0.1";

export type PortMessage =
  | {
      readonly kind: "socket";
      readonly id: number;
      readonly path: string;
      readonly protocol: string;
    }
  | { readonly kind: "opened"; readonly id: number }
  | { readonly kind: "frame"; readonly id: number; readonly data: SocketData }
  | { readonly kind: "shut"; readonly id: number; readonly code: number; readonly reason: string };

export interface PortEnd {
  open(handlers: { readonly message: (data: unknown) => void; readonly closed: () => void }): void;
  post(message: PortMessage): void;
  close(): void;
}

type Post = (message: PortMessage) => void;

type SocketData = string | Uint8Array<ArrayBuffer>;

type SocketListener = (event: {
  readonly data: unknown;
  readonly code: number;
  readonly reason: string;
}) => void;

/** A WebSocket as both ends of the relay use it: a browser one, `ws`, or the relay's own. */
export interface SocketLike {
  binaryType: string;
  readonly readyState: number;
  send(data: SocketData): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open" | "error", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
  addEventListener(
    type: "close",
    listener: (event: { readonly code: number; readonly reason: string }) => void,
  ): void;
}

export type OpenWireSocket = (url: string, protocol: string) => SocketLike;

export type DialSocket = (path: string, protocol: string) => SocketLike;

export function messagePortEnd(port: MessagePort): PortEnd {
  return {
    open({ message, closed }) {
      port.addEventListener("message", (event) => message(event.data));
      port.addEventListener("close", closed, { once: true });
      port.start();
    },
    post: (message) => port.postMessage(message),
    close: () => port.close(),
  };
}

export function hostSocket(connect: () => Promise<PortEnd>): OpenWireSocket {
  let current: Promise<Client> | undefined;

  const client = (): Promise<Client> => {
    if (current !== undefined) return current;

    const opening = connect().then(
      (port) =>
        openClient(port, () => {
          if (current === opening) current = undefined;
        }),
      (cause: unknown) => {
        if (current === opening) current = undefined;

        throw new TypeError(cause instanceof Error ? cause.message : String(cause));
      },
    );

    current = opening;

    return opening;
  };

  return (url, protocol) => {
    const target = new URL(url);

    return portSocket(client, `${target.pathname}${target.search}`, protocol);
  };
}

function portSocket(client: () => Promise<Client>, path: string, protocol: string): SocketLike {
  const listeners = new Map<string, Set<SocketListener>>();
  let opened: OpenedSocket | null = null;
  let shut = false;
  let readyState = 0;

  const emit = (type: string, data: unknown, code = 0, reason = ""): void => {
    const known = listeners.get(type);

    if (known === undefined || known.size === 0) return;
    const event = { data, code, reason };

    for (const listener of known) listener(event);
  };

  const close = (code: number, reason: string): void => {
    if (shut) return;
    shut = true;
    readyState = 3;
    emit("close", undefined, code, reason);
  };

  void client().then(
    (connected) => {
      if (shut) return;
      opened = connected.dial(path, protocol, {
        opened: () => {
          readyState = 1;
          emit("open", undefined);
        },
        frame: (data) => emit("message", typeof data === "string" ? data : data.buffer),
        shut: (code, reason) => {
          if (code === 1006) emit("error", undefined);
          close(code, reason);
        },
      });
    },
    (cause: unknown) => {
      emit("error", undefined);
      close(1006, cause instanceof Error ? cause.message : String(cause));
    },
  );

  return {
    binaryType: "arraybuffer",
    get readyState() {
      return readyState;
    },
    send(data) {
      if (opened === null || shut) throw new TypeError("The Nyte host's socket is not open.");
      opened.send(data);
    },
    close(code?: number, reason?: string) {
      opened?.close(code ?? 1000, reason ?? "");
      close(code ?? 1000, reason ?? "");
    },
    addEventListener(type: string, listener: SocketListener) {
      let known = listeners.get(type);

      if (known === undefined) {
        known = new Set<SocketListener>();
        listeners.set(type, known);
      }

      known.add(listener);
    },
  };
}

interface OpenedSocket {
  send(data: SocketData): void;
  close(code: number, reason: string): void;
}

interface SocketHandlers {
  readonly opened: () => void;
  readonly frame: (data: SocketData) => void;
  readonly shut: (code: number, reason: string) => void;
}

export function servePort(port: PortEnd, dial: DialSocket): void {
  const sockets = new Map<number, SocketLike>();
  const post: Post = (message) => port.post(message);

  const shut = (): void => {
    for (const socket of sockets.values()) socket.close(1001, "The window closed.");
    sockets.clear();
  };

  port.open({
    message(data) {
      if (!followsPortProtocol(data) || data.kind === "opened") {
        port.close();
        shut();

        return;
      }

      relaySocket(data);
    },
    closed: shut,
  });

  function relaySocket(message: Exclude<PortMessage, { kind: "opened" }>): void {
    const id = message.id;

    if (message.kind === "frame") {
      sockets.get(id)?.send(message.data);

      return;
    }

    if (message.kind === "shut") {
      sockets.get(id)?.close(sendableCode(message.code), message.reason);
      sockets.delete(id);

      return;
    }

    if (sockets.has(id)) {
      post({ kind: "shut", id, code: 1011, reason: "The host's socket is not served here." });

      return;
    }

    const socket = dial(message.path, message.protocol);
    socket.binaryType = "arraybuffer";
    sockets.set(id, socket);
    socket.addEventListener("open", () => post({ kind: "opened", id }));
    socket.addEventListener("message", (event) => {
      if (typeof event.data === "string") post({ kind: "frame", id, data: event.data });
      else if (event.data instanceof ArrayBuffer) {
        post({ kind: "frame", id, data: new Uint8Array(event.data) });
      }
    });
    socket.addEventListener("close", (event) => {
      if (sockets.get(id) !== socket) return;
      sockets.delete(id);
      post({ kind: "shut", id, code: event.code, reason: event.reason });
    });
  }
}

interface Client {
  dial(path: string, protocol: string, handlers: SocketHandlers): OpenedSocket;
}

function openClient(port: PortEnd, lost: () => void): Client {
  const sockets = new Map<number, SocketHandlers>();
  const post: Post = (message) => port.post(message);
  let next = 0;
  let closed = false;

  const shut = (): void => {
    if (closed) return;
    closed = true;
    lost();

    for (const socket of sockets.values()) socket.shut(1006, "The Nyte host's port closed.");
    sockets.clear();
  };

  port.open({
    message(data) {
      if (!followsPortProtocol(data) || data.kind === "socket") {
        port.close();
        shut();

        return;
      }

      if (data.kind === "frame") {
        sockets.get(data.id)?.frame(data.data);

        return;
      }

      if (data.kind === "opened") {
        sockets.get(data.id)?.opened();

        return;
      }

      const socket = sockets.get(data.id);
      sockets.delete(data.id);
      socket?.shut(data.code, data.reason);
    },
    closed: shut,
  });

  return {
    dial(path, protocol, handlers) {
      const id = next++;

      if (closed) {
        queueMicrotask(() => handlers.shut(1006, "The Nyte host's port closed."));

        return { send: () => undefined, close: () => undefined };
      }

      sockets.set(id, handlers);
      post({ kind: "socket", id, path, protocol });

      return {
        send: (data) => post({ kind: "frame", id, data }),
        close(code, reason) {
          if (!sockets.delete(id)) return;
          post({ kind: "shut", id, code, reason });
        },
      };
    },
  };
}

function followsPortProtocol(data: unknown): data is PortMessage {
  if (typeof data !== "object" || data === null) return false;

  if (!("kind" in data) || !("id" in data)) return false;
  const { kind, id } = data;

  if (typeof kind !== "string" || typeof id !== "number" || !Number.isInteger(id) || id < 0) {
    return false;
  }

  switch (kind) {
    case "frame":
      return "data" in data && (typeof data.data === "string" || data.data instanceof Uint8Array);
    case "opened":
      return true;
    case "socket":
      return (
        "path" in data &&
        "protocol" in data &&
        typeof data.path === "string" &&
        typeof data.protocol === "string"
      );
    case "shut":
      return (
        "code" in data &&
        "reason" in data &&
        typeof data.code === "number" &&
        Number.isInteger(data.code) &&
        typeof data.reason === "string"
      );
    default:
      return false;
  }
}

function sendableCode(code: number): number {
  return code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
}
