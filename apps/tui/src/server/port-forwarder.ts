import { createServer } from "node:net";
import type { Server, Socket } from "node:net";
import type { ConnectionState, Live } from "@nyte-ai/sdk/connect";
import type { PortsListening, PortsPort } from "@nyte-ai/sdk/server";
import { BYTES_SUBPROTOCOL, openByteStream } from "@nyte-ai/sdk/server/bytes";
import type { ByteStream, BytesSocket } from "@nyte-ai/sdk/server/bytes";

/**
 * While connected, every TCP port the server's processes listen on is open at the same port on
 * this Mac, on both 127.0.0.1 and ::1, so `localhost` in the agent's output opens here. A port
 * this Mac already uses stays the server's alone; it is tried again while it stays busy here.
 */
export interface PortForwarder {
  /** Opens `port` here at once, as a sign-in's callback needs; false when this Mac uses it. */
  ensure(port: number): Promise<boolean>;
  forwarded(): readonly number[];
  close(): void;
}

/** What forwarding needs of the connection to the server. */
export interface PortsLink {
  readonly state: Live<ConnectionState>;
  /** A ticket for one stream to `port` on the server's machine. */
  ticket(port: number, signal: AbortSignal): Promise<string>;
  ports(signal: AbortSignal): AsyncIterable<PortsListening>;
}

export interface ForwarderOptions {
  readonly connection: PortsLink;
  /** The server's `/api/data`, such as `wss://studio.tail1234.ts.net/api/data`. */
  readonly dataUrl: string;
  readonly openSocket?: (url: string) => BytesSocket;
  readonly retryMs?: number;
}

const LOWEST_PORT = 1024;
const HIGHEST_PORT = 65_535;
const TX_PAUSE_BYTES = 256 << 10;
const TX_RESUME_BYTES = 128 << 10;

const REACHABLE = new Set(["127.0.0.1", "::1", "0.0.0.0", "::"]);

function closeServer(server: Server): Promise<void> {
  return new Promise((closed) => {
    try {
      server.close(() => closed());
    } catch {
      closed();
    }
  });
}

function errorCode(cause: unknown): string | undefined {
  return typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    typeof cause.code === "string"
    ? cause.code
    : undefined;
}

/** The ports worth opening here: loopback or every address, unprivileged, once each. */
export function forwardable(ports: readonly PortsPort[]): ReadonlySet<number> {
  return new Set(
    ports
      .filter(
        (one) => one.port >= LOWEST_PORT && one.port <= HIGHEST_PORT && REACHABLE.has(one.address),
      )
      .map((one) => one.port),
  );
}

export function forwardPorts(options: ForwarderOptions): PortForwarder {
  const { connection, dataUrl } = options;
  const openSocket =
    options.openSocket ?? ((url: string): BytesSocket => new WebSocket(url, BYTES_SUBPROTOCOL));
  const retryMs = options.retryMs ?? 5000;
  const life = new AbortController();
  const listening = new Map<number, readonly Server[]>();
  const closing = new Map<number, Promise<void>>();
  const binding = new Map<number, Promise<boolean>>();
  const busy = new Set<number>();
  const ensured = new Set<number>();
  const sockets = new Set<Socket>();
  let wanted: ReadonlySet<number> = new Set();
  let retryTimer: ReturnType<typeof setInterval> | null = null;

  const syncRetryTimer = (): void => {
    const shouldRetry = !life.signal.aborted && busy.size > 0;

    if (shouldRetry && retryTimer === null) {
      retryTimer = setInterval(() => {
        for (const port of busy) {
          if (wanted.has(port) || ensured.has(port)) void bind(port);
        }
      }, retryMs);
    } else if (!shouldRetry && retryTimer !== null) {
      clearInterval(retryTimer);
      retryTimer = null;
    }
  };

  const relay = async (socket: Socket, port: number): Promise<void> => {
    sockets.add(socket);
    socket.setNoDelay(true);
    socket.pause();
    socket.on("error", () => socket.destroy());

    const attempt = new AbortController();
    const abortAttempt = (): void => attempt.abort();

    life.signal.addEventListener("abort", abortAttempt, { once: true });

    let stream: ByteStream | null = null;
    let ws: BytesSocket | null = null;
    let pendingAck = 0;
    let waitingDrain = false;

    const flushAck = (): void => {
      if (stream === null || pendingAck === 0) return;
      const bytes = pendingAck;

      pendingAck = 0;
      stream.taken(bytes);
    };

    socket.once("close", () => {
      sockets.delete(socket);
      attempt.abort();
      life.signal.removeEventListener("abort", abortAttempt);

      if (stream !== null) {
        stream.reset("the connection on this Mac closed");
      } else if (ws !== null) {
        try {
          ws.close(1000);
        } catch {}
      }
    });

    try {
      const ticketPromise = connection.ticket(port, attempt.signal);

      ws = openSocket(dataUrl);
      const ticket = await ticketPromise;

      if (socket.destroyed || attempt.signal.aborted) {
        try {
          ws.close(1000);
        } catch {}

        return;
      }

      stream = await openByteStream(ws, ticket, {
        data(chunk) {
          if (socket.destroyed) return;
          pendingAck += chunk.length;

          if (socket.write(chunk)) {
            if (!waitingDrain) flushAck();
          } else if (!waitingDrain) {
            waitingDrain = true;
            socket.once("drain", () => {
              waitingDrain = false;
              flushAck();
            });
          }
        },
        end: () => {
          if (!socket.destroyed) socket.end();
        },
        closed(error) {
          if (socket.destroyed) return;
          if (error === null) socket.end();
          else socket.destroy();
        },
      });
    } catch {
      if (ws !== null && stream === null) {
        try {
          ws.close(1000);
        } catch {}
      }
      socket.destroy();

      return;
    }

    if (socket.destroyed || attempt.signal.aborted) {
      stream.reset("the connection on this Mac closed");

      return;
    }

    if (!waitingDrain) flushAck();

    const opened = stream;
    let queuedBytes = 0;
    let paused = false;

    socket.on("data", (chunk: Buffer) => {
      queuedBytes += chunk.length;

      if (!paused && queuedBytes >= TX_PAUSE_BYTES) {
        paused = true;
        socket.pause();
      }

      opened.write(chunk).then(
        () => {
          queuedBytes -= chunk.length;

          if (paused && queuedBytes < TX_RESUME_BYTES && !socket.destroyed) {
            paused = false;
            socket.resume();
          }
        },
        () => socket.destroy(),
      );
    });
    socket.once("end", () => opened.end());
    socket.resume();
  };

  const unbind = (port: number): void => {
    const servers = listening.get(port);

    listening.delete(port);

    if (servers === undefined) return;
    const shutting = Promise.all(servers.map(closeServer)).then(() => undefined);

    closing.set(port, shutting);
    void shutting.finally(() => {
      if (closing.get(port) === shutting) closing.delete(port);
    });
  };

  const bind = (port: number): Promise<boolean> => {
    if (!Number.isInteger(port) || port < LOWEST_PORT || port > HIGHEST_PORT) {
      return Promise.resolve(false);
    }

    if (listening.has(port)) return Promise.resolve(true);
    const pending = binding.get(port);

    if (pending !== undefined) return pending;

    const attempt = (async (): Promise<boolean> => {
      const prior = closing.get(port);

      if (prior !== undefined) await prior;

      if (life.signal.aborted || connection.state.get().kind !== "open") return false;

      const servers: Server[] = [];

      for (const host of ["127.0.0.1", "::1"]) {
        const server = createServer({ noDelay: true, allowHalfOpen: true }, (socket) => {
          void relay(socket, port);
        });

        try {
          await new Promise<void>((bound, failed) => {
            server.once("error", failed);
            server.listen({ port, host, ipv6Only: host === "::1", exclusive: true }, () => {
              server.off("error", failed);
              bound();
            });
          });
          server.on("error", () => unbind(port));
          servers.push(server);
        } catch (cause) {
          server.close();
          const code = errorCode(cause);

          if (
            host === "::1" &&
            servers.length > 0 &&
            (code === "EAFNOSUPPORT" || code === "EADDRNOTAVAIL")
          ) {
            continue;
          }

          for (const opened of servers) opened.close();
          busy.add(port);
          syncRetryTimer();

          return false;
        }
      }

      if (
        life.signal.aborted ||
        connection.state.get().kind !== "open" ||
        (!wanted.has(port) && !ensured.has(port))
      ) {
        for (const server of servers) server.close();

        return false;
      }

      busy.delete(port);
      syncRetryTimer();
      listening.set(port, servers);

      return true;
    })();

    binding.set(port, attempt);

    return attempt.finally(() => binding.delete(port));
  };

  const reconcile = (ports: ReadonlySet<number>, complete: boolean): void => {
    wanted = complete ? ports : new Set([...wanted, ...ports]);

    if (complete) {
      for (const port of listening.keys()) {
        if (!ports.has(port) && !ensured.has(port)) unbind(port);
      }

      for (const port of busy) {
        if (!ports.has(port) && !ensured.has(port)) busy.delete(port);
      }
      syncRetryTimer();
    }

    for (const port of wanted) void bind(port);
  };

  const dropAll = (): void => {
    for (const port of listening.keys()) unbind(port);
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    busy.clear();
    ensured.clear();
    wanted = new Set();
    syncRetryTimer();
  };

  const stopFollowing = connection.state.subscribe(() => {
    if (connection.state.get().kind !== "open") dropAll();
  });

  void (async () => {
    try {
      for await (const listed of connection.ports(life.signal)) {
        reconcile(forwardable(listed.ports), listed.complete);
      }
    } catch {
      dropAll();
    }
  })();

  return {
    async ensure(port) {
      if (!Number.isInteger(port) || port < LOWEST_PORT || port > HIGHEST_PORT) return false;
      ensured.add(port);
      const ok = await bind(port);

      if (!ok) ensured.delete(port);

      return ok;
    },
    forwarded: () => [...listening.keys()].toSorted((a, b) => a - b),
    close() {
      life.abort();
      syncRetryTimer();
      stopFollowing();
      dropAll();
    },
  };
}
