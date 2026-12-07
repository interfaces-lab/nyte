import { connect, methods, schemaHash, ServerError } from "../server/client.ts";
import type {
  Events,
  Method,
  Params,
  Result,
  Server,
  ServerSocket,
  Stream,
} from "../server/client.ts";
import { cell } from "./live.ts";
import type { Live } from "./live.ts";
import { createOutbox } from "./outbox.ts";
import type { Outbox, OutboxStore } from "./outbox.ts";

export type Dial = () => ServerSocket;

export type ServerInfo = Result<"server.version">;

export type ConnectionState =
  | { readonly kind: "connecting" }
  | { readonly kind: "open"; readonly server: ServerInfo; readonly sameSchema: boolean }
  | { readonly kind: "away"; readonly reason: string; readonly retryAt: number }
  | { readonly kind: "refused"; readonly reason: "other-server"; readonly message: string }
  | { readonly kind: "closed" };

export interface OpenOptions {
  readonly outbox?: OutboxStore;
  readonly server?: string;
}

export interface CallOptions {
  readonly signal?: AbortSignal;
}

export interface Connection {
  readonly state: Live<ConnectionState>;
  readonly outbox: Outbox;
  call<M extends Method>(method: M, params: Params<M>, options?: CallOptions): Promise<Result<M>>;
  watch<M extends Stream>(
    method: M,
    params: Params<M>,
    options?: CallOptions,
  ): AsyncIterable<Events<M>>;
  wake(): void;
  close(): void;
}

interface Attempt {
  readonly server: Server;
  readonly lost: Promise<never>;
  drop(reason: string): void;
}

const FIRST_RETRY_MS = 250;
const LONGEST_RETRY_MS = 5000;
const PROBE_MS = 3000;

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function aborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function connectionLost(cause: unknown, signal: AbortSignal | undefined): cause is ServerError {
  if (!(cause instanceof ServerError) || aborted(signal)) return false;

  return cause.code === "unavailable" || cause.code === "canceled";
}

function jittered(ms: number): number {
  return Math.round(ms * (0.8 + Math.random() * 0.4));
}

export function open(dial: Dial, options: OpenOptions = {}): Connection {
  const state = cell<ConnectionState>({ kind: "connecting" });
  let closed = false;
  let current: Attempt | null = null;
  let connecting: Promise<Attempt> | null = null;
  let nudge = Promise.withResolvers<void>();

  const stopped = (): ServerError =>
    new ServerError(
      "unavailable",
      state.get().kind === "refused"
        ? "Another server answered at this address."
        : "The connection was closed.",
    );

  const attempt = async (): Promise<Attempt> => {
    const socket = dial();
    const server = connect(socket);
    const gone = Promise.withResolvers<never>();
    gone.promise.catch(() => undefined);
    let dropped = false;

    const made: Attempt = {
      server,
      lost: gone.promise,
      drop(reason) {
        if (dropped) return;
        dropped = true;
        server.close();
        gone.reject(new ServerError("unavailable", reason));

        if (current !== made) return;
        current = null;

        if (closed || state.get().kind === "refused") return;
        state.set({ kind: "away", reason, retryAt: Date.now() });
        void connected().catch(() => undefined);
      },
    };

    socket.addEventListener("close", () => made.drop("The connection to the server closed."));

    let info: ServerInfo;

    try {
      info = await Promise.race([server.call("server.version", {}), gone.promise]);
    } catch (cause) {
      made.drop(message(cause));

      throw cause;
    }

    if (options.server !== undefined && info.id !== options.server) {
      state.set({
        kind: "refused",
        reason: "other-server",
        message: `Server ${info.id} answered, not ${options.server}.`,
      });
      made.drop("Another server answered.");

      throw stopped();
    }

    current = made;
    state.set({ kind: "open", server: info, sameSchema: info.schema === schemaHash });

    return made;
  };

  const connected = (): Promise<Attempt> => {
    if (current !== null) return Promise.resolve(current);

    connecting ??= (async () => {
      try {
        for (let wait = FIRST_RETRY_MS; ; wait = Math.min(wait * 2, LONGEST_RETRY_MS)) {
          if (closed || state.get().kind === "refused") throw stopped();

          try {
            return await attempt();
          } catch (cause) {
            if (closed || state.get().kind === "refused") throw stopped();
            const pause = jittered(wait);

            state.set({ kind: "away", reason: message(cause), retryAt: Date.now() + pause });
            await Promise.race([
              new Promise((resolve) => setTimeout(resolve, pause)),
              nudge.promise,
            ]);
          }
        }
      } finally {
        connecting = null;
      }
    })();

    return connecting;
  };

  const call = async <M extends Method>(
    method: M,
    params: Params<M>,
    callOptions?: CallOptions,
  ): Promise<Result<M>> => {
    for (;;) {
      const live = await connected();

      try {
        return await Promise.race([live.server.call(method, params, callOptions), live.lost]);
      } catch (cause) {
        if (!connectionLost(cause, callOptions?.signal)) throw cause;
        live.drop(cause.message);

        if (methods[method].repeatable !== true) {
          throw new ServerError(
            "unknown",
            `${method} may have run: the connection dropped before the server answered.`,
          );
        }
      }
    }
  };

  async function* watch<M extends Stream>(
    method: M,
    params: Params<M>,
    callOptions?: CallOptions,
  ): AsyncGenerator<Events<M>> {
    const signal = callOptions?.signal;

    while (!aborted(signal)) {
      const live = await connected();

      try {
        for await (const event of live.server.watch(method, params, callOptions)) yield event;

        return;
      } catch (cause) {
        if (aborted(signal)) return;
        if (!connectionLost(cause, signal)) throw cause;
        live.drop(cause.message);

        if (methods[method].repeatable !== true) {
          throw new ServerError(
            "unknown",
            `${method} ended when the connection dropped, and isn't safe to open again.`,
          );
        }
      }
    }
  }

  void connected().catch(() => undefined);

  return {
    state,
    outbox: createOutbox(call, options.outbox),
    call,
    watch,
    wake() {
      const waiting = nudge;
      nudge = Promise.withResolvers<void>();
      waiting.resolve();

      const live = current;

      if (live === null) return;

      const late = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("The server didn't answer.")), PROBE_MS),
      );

      Promise.race([live.server.call("server.version", {}), live.lost, late]).catch(
        (cause: unknown) => live.drop(message(cause)),
      );
    },
    close() {
      closed = true;
      current?.drop("The connection was closed.");
      nudge.resolve();
      state.set({ kind: "closed" });
    },
  };
}
