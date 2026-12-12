import { connect, methods, schemaHash, ServerError } from "../server/client.ts";
import type { Method, Result, Server, ServerSocket, Serving } from "../server/client.ts";
import { cell } from "./live.ts";
import type { Live } from "./live.ts";
import { createOutbox } from "./outbox.ts";
import type { Outbox, OutboxStore, Upload } from "./outbox.ts";

export type { CallOptions, Serving } from "../server/client.ts";

/**
 * Makes a new socket to the server's control socket each time {@linkcode open} connects or
 * reconnects, such as `webSocketDial(url)`. `serve` names the services the connection answers,
 * when it serves any.
 */
export type Dial = (serve?: readonly string[]) => ServerSocket;
/** What the server says about itself when a connection opens. */
export type ServerInfo = Result<"server.version">;

/**
 * Why a connection stopped trying: `other-server` when a server other than
 * {@linkcode OpenOptions.server} answered, `unpaired` when the server doesn't know this device,
 * such as after the owner removed it. Pair again, then open a new connection.
 */
export type RefusedReason = "other-server" | "unpaired";

/**
 * Where a {@linkcode Connection} is. `away` retries on its own at `retryAt` (or at
 * {@linkcode Connection.wake}); `refused` and `closed` are final.
 *
 * @see {@linkcode Connection.state}
 */
export type ConnectionState =
  | { readonly kind: "connecting" }
  | { readonly kind: "open"; readonly server: ServerInfo; readonly sameSchema: boolean }
  | { readonly kind: "away"; readonly reason: string; readonly retryAt: number }
  | { readonly kind: "refused"; readonly reason: RefusedReason; readonly message: string }
  | { readonly kind: "closed" };

/** How {@linkcode open} connects. */
export interface OpenOptions {
  /** Where queued messages are kept across restarts. @default memoryOutbox() */
  readonly outbox?: OutboxStore;
  /**
   * Puts a queued message's local files on the server's host before it is sent. Without it, a
   * message can carry only files already uploaded.
   */
  readonly upload?: Upload;
  /** The server id this device paired with; another server answering is refused. */
  readonly server?: string;
  /** The services this connection answers for the server, such as `canvas`. */
  readonly serving?: Serving;
}

/**
 * A connection to the server that reconnects on its own. `call` and `watch` wait for it to open;
 * a dropped call is sent again only when the API says it may be.
 *
 * @see {@linkcode open}
 */
export interface Connection extends Pick<Server, "call" | "watch" | "close"> {
  /** Where the connection is, as it changes. */
  readonly state: Live<ConnectionState>;
  /** Messages queued to send, kept across drops and, with an {@linkcode OutboxStore}, restarts. */
  readonly outbox: Outbox;
  /** Retries now instead of waiting, and checks that an open connection still answers. */
  wake(): void;
}

const FIRST_RETRY_MS = 250;
const LONGEST_RETRY_MS = 5000;
const PROBE_MS = 3000;

const msg = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));
const aborted = (signal?: AbortSignal): boolean => signal?.aborted === true;

/**
 * Opens a connection to the server through `dial`, retrying with backoff while it is away.
 *
 * @example
 * ```ts
 * const connection = open(webSocketDial(url), { server: pairedServerId, outbox: store });
 * connection.state.subscribe(() => render(connection.state.get()));
 * ```
 */
export function open(dial: Dial, options: OpenOptions = {}): Connection {
  const state = cell<ConnectionState>({ kind: "connecting" });
  const serve = Object.entries(options.serving ?? {}).flatMap(([name, h]) => (h ? [name] : []));
  let closed = false;
  let current: Server | null = null;
  let connecting: Promise<Server> | null = null;
  let retryNow = (): void => undefined;

  const halted = (): boolean => closed || state.get().kind === "refused";
  const stopped = (): ServerError => {
    const now = state.get();

    return new ServerError(
      "unavailable",
      now.kind === "refused" ? now.message : "The connection was closed.",
    );
  };

  const drop = (server: Server, reason: string): void => {
    const active = current === server;
    if (active) current = null;
    server.close();
    if (!active || halted()) return;
    state.set({ kind: "away", reason, retryAt: Date.now() });
    void connected().catch(() => undefined);
  };

  const attempt = async (): Promise<Server> => {
    const socket = serve.length > 0 ? dial(serve) : dial();
    const server = connect(socket, serve.length > 0 ? options.serving : undefined);
    socket.addEventListener("close", () => drop(server, "The connection to the server closed."));
    try {
      const info = await server.call("server.version", {}).catch((cause: unknown) => {
        if (cause instanceof ServerError && cause.code === "denied" && !closed) {
          state.set({ kind: "refused", reason: "unpaired", message: msg(cause) });
          throw stopped();
        }
        throw cause;
      });
      if (closed) throw stopped();
      if (options.server !== undefined && info.id !== options.server) {
        state.set({
          kind: "refused",
          reason: "other-server",
          message: `Server ${info.id} answered, not ${options.server}.`,
        });
        throw stopped();
      }
      current = server;
      state.set({ kind: "open", server: info, sameSchema: info.schema === schemaHash });
      return server;
    } catch (cause) {
      server.close();
      throw cause;
    }
  };

  const connected = (): Promise<Server> => {
    if (current !== null) return Promise.resolve(current);
    return (connecting ??= (async () => {
      try {
        for (let wait = FIRST_RETRY_MS; ; wait = Math.min(wait * 2, LONGEST_RETRY_MS)) {
          if (halted()) throw stopped();
          try {
            return await attempt();
          } catch (cause) {
            if (halted()) throw stopped();
            const pause = Math.round(wait * (0.8 + Math.random() * 0.4));
            state.set({ kind: "away", reason: msg(cause), retryAt: Date.now() + pause });
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, pause);
              retryNow = () => {
                clearTimeout(timer);
                resolve();
              };
            });
          }
        }
      } finally {
        connecting = null;
      }
    })());
  };

  const onLost = (live: Server, method: Method, cause: unknown, signal?: AbortSignal): void => {
    if (
      !(cause instanceof ServerError) ||
      aborted(signal) ||
      (cause.code !== "unavailable" && cause.code !== "canceled")
    ) {
      throw cause;
    }
    drop(live, cause.message);
    if (methods[method].repeatable !== true) {
      const detail = methods[method].stream
        ? "ended when the connection dropped, and isn't safe to open again."
        : "may have run: the connection dropped before the server answered.";
      throw new ServerError("unknown", `${method} ${detail}`);
    }
  };

  const call: Server["call"] = async (method, params, opts) => {
    for (;;) {
      const live = await connected();
      try {
        return await live.call(method, params, opts);
      } catch (cause) {
        onLost(live, method, cause, opts?.signal);
      }
    }
  };

  const watch: Server["watch"] = async function* (method, params, opts) {
    while (!aborted(opts?.signal)) {
      const live = await connected();
      try {
        return yield* live.watch(method, params, opts);
      } catch (cause) {
        if (aborted(opts?.signal)) return undefined;
        onLost(live, method, cause, opts?.signal);
      }
    }
    return undefined;
  };

  void connected().catch(() => undefined);

  const ending = new AbortController();

  return {
    state,
    outbox: createOutbox({
      call,
      ready: connected,
      signal: ending.signal,
      store: options.outbox,
      upload: options.upload,
    }),
    call,
    watch,
    wake() {
      retryNow();
      const live = current;
      if (live === null) return;
      const late = new AbortController();
      const timer = setTimeout(() => late.abort(), PROBE_MS);
      live
        .call("server.version", {}, { signal: late.signal })
        .catch((cause: unknown) =>
          drop(live, late.signal.aborted ? "The server didn't answer." : msg(cause)),
        )
        .finally(() => clearTimeout(timer));
    },
    close() {
      closed = true;
      ending.abort();
      if (current !== null) drop(current, "The connection was closed.");
      retryNow();
      state.set({ kind: "closed" });
    },
  };
}
