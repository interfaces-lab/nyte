import type { Server } from "@nyte-ai/sdk/server";
import { untilAborted } from "./read.ts";

export interface Link {
  server(signal?: AbortSignal): Promise<Server>;
  connect(server: Server): () => void;
}

export function createLink(): Link {
  let serverDeferred = Promise.withResolvers<Server>();
  let currentServer: Server | undefined;

  return {
    server(signal) {
      if (currentServer !== undefined) {
        signal?.throwIfAborted();

        return Promise.resolve(currentServer);
      }

      return untilAborted(serverDeferred.promise, signal);
    },

    connect(server) {
      currentServer = server;
      serverDeferred.resolve(server);
      const boundDeferred = serverDeferred;

      return () => {
        if (serverDeferred === boundDeferred && currentServer === server) {
          currentServer = undefined;
          serverDeferred = Promise.withResolvers<Server>();
        }
      };
    },
  };
}
