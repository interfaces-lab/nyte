import type { Server } from "@nyte-ai/sdk/server";

/**
 * The worker's connection to the server, for what works outside a run: the stores, and the
 * requests the server sends. The manager connects it once the server has taken its hello and
 * disconnects it when the connection goes.
 */
export interface Link {
  /** Resolves with the connection there is now, waiting while there is none. */
  server(signal?: AbortSignal): Promise<Server>;
  /** Makes a connection the link's. Returns what takes it away again. */
  connect(server: Server): () => void;
}

export function createLink(): Link {
  let connected = Promise.withResolvers<Server>();

  return {
    async server(signal) {
      signal?.throwIfAborted();
      if (signal === undefined) return connected.promise;

      const aborted = Promise.withResolvers<never>();
      const abort = (): void => aborted.reject(signal.reason);

      signal.addEventListener("abort", abort, { once: true });

      try {
        return await Promise.race([connected.promise, aborted.promise]);
      } finally {
        signal.removeEventListener("abort", abort);
      }
    },

    connect(server) {
      connected.resolve(server);
      const held = connected;

      return () => {
        if (connected === held) connected = Promise.withResolvers<Server>();
      };
    },
  };
}
