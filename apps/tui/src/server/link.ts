import { ServerError } from "@nyte-ai/sdk/server";
import type { Events, Method, Params, Result, Server, Stream } from "@nyte-ai/sdk/server";

export type LinkState =
  | { readonly kind: "connecting" }
  | { readonly kind: "open"; readonly server: Result<"server.version"> }
  | { readonly kind: "away"; readonly reason: string };

/**
 * One connection to a server that comes back by itself. A call waits for the
 * connection; a `follow` picks its stream up again from the last cursor it saw.
 */
export interface Link {
  /**
   * Calls a method. With `resend`, a call the connection dropped is sent again
   * once it is back: pass it only for calls the server makes safe to repeat.
   */
  call<M extends Method>(
    method: M,
    params: Params<M>,
    options?: { readonly resend?: boolean },
  ): Promise<Result<M>>;
  /** Follows a stream until `signal` aborts. `params` gets the cursor to resume after. */
  follow<M extends Stream>(
    method: M,
    params: (after: string | undefined) => Params<M>,
    signal: AbortSignal,
  ): AsyncIterable<Events<M>>;
  state(): LinkState;
  onState(listener: (state: LinkState) => void): () => void;
  close(): void;
}

interface Live {
  readonly server: Server;
  readonly lost: Promise<never>;
  drop(reason: string): void;
}

const FIRST_RETRY_MS = 250;

const LONGEST_RETRY_MS = 5000;

function unavailable(cause: unknown): cause is ServerError {
  return cause instanceof ServerError && cause.code === "unavailable";
}

export function openLink(dial: () => Server): Link {
  let state: LinkState = { kind: "connecting" };
  let closed = false;
  let live: Promise<Live> | null = null;
  const listeners = new Set<(state: LinkState) => void>();

  const publish = (next: LinkState): void => {
    state = next;

    for (const listener of listeners) listener(next);
  };

  const connectOnce = async (): Promise<Live> => {
    const server = dial();
    const lost = Promise.withResolvers<never>();
    lost.promise.catch(() => undefined);
    let dropped = false;

    const connection: Live = {
      server,
      lost: lost.promise,
      drop(reason) {
        if (dropped) return;
        dropped = true;
        server.close();
        lost.reject(new ServerError("unavailable", reason));

        if (closed) return;
        live = null;
        publish({ kind: "away", reason });
      },
    };

    try {
      const version = await server.call("server.version", {});
      publish({ kind: "open", server: version });

      return connection;
    } catch (cause) {
      server.close();

      throw cause;
    }
  };

  const connected = (): Promise<Live> => {
    live ??= (async () => {
      for (let wait = FIRST_RETRY_MS; ; wait = Math.min(wait * 2, LONGEST_RETRY_MS)) {
        if (closed) throw new ServerError("unavailable", "The connection was closed.");

        try {
          return await connectOnce();
        } catch (cause) {
          publish({ kind: "away", reason: cause instanceof Error ? cause.message : String(cause) });
          await new Promise((resolve) => setTimeout(resolve, wait));
        }
      }
    })();

    return live;
  };

  return {
    async call(method, params, options) {
      for (;;) {
        const connection = await connected();

        try {
          return await Promise.race([connection.server.call(method, params), connection.lost]);
        } catch (cause) {
          if (!unavailable(cause)) throw cause;
          connection.drop(cause.message);

          if (options?.resend !== true || closed) throw cause;
        }
      }
    },

    async *follow(method, params, signal) {
      let cursor: string | undefined;

      while (!signal.aborted) {
        const connection = await connected().catch(() => null);

        if (connection === null) return;

        try {
          for await (const event of connection.server.watch(method, params(cursor), { signal })) {
            if ("cursor" in event && typeof event.cursor === "string") cursor = event.cursor;
            yield event;
          }

          return;
        } catch (cause) {
          const stopping =
            cause instanceof ServerError && cause.code === "canceled" && !signal.aborted;

          if (!unavailable(cause) && !stopping) throw cause;
          connection.drop(cause instanceof Error ? cause.message : String(cause));
        }
      }
    },

    state: () => state,
    onState(listener) {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    close() {
      closed = true;
      void live?.then(
        (connection) => connection.server.close(),
        () => undefined,
      );
    },
  };
}
