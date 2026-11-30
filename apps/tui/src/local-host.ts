import { connect } from "@nyte-ai/sdk/client";
import type { ClientConnection } from "@nyte-ai/sdk/client";
import { attachFailure, findEndpoint } from "./host-socket.ts";
import { VERSION } from "./version.ts";

export type HostSource =
  | { readonly kind: "local" }
  | { readonly kind: "attached"; readonly url: string };

export interface HostSession {
  readonly connection: ClientConnection;
  close(): Promise<void>;
}

export async function connectHost(source: HostSource, kind: "tui" | "cli"): Promise<HostSession> {
  const endpoint = await findEndpoint(source);

  const connection = await connect({
    url: endpoint.url,
    client: { kind, name: "nyte", version: VERSION },
    transport: { socket: endpoint.socket },
  }).catch((cause: unknown) => attachFailure(endpoint, cause));

  return {
    connection,
    async close() {
      await connection.close().catch(() => undefined);
    },
  };
}
