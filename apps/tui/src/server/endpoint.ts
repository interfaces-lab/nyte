import { homedir } from "node:os";
import { join } from "node:path";
import type { Dial } from "@nyte-ai/sdk/connect";
import { localSocket } from "@nyte-ai/sdk/server/node";

export type Endpoint =
  | { readonly kind: "local"; readonly home: string; readonly socket: string }
  | { readonly kind: "remote"; readonly url: string };

/** Where the server is: `--host-url`, else the socket in `--home`, `$NYTE_HOME` or `~/.nyte`. */
export function resolveEndpoint(
  flags: { readonly home?: string; readonly hostUrl?: string },
  env: Readonly<Record<string, string | undefined>>,
): Endpoint {
  if (flags.hostUrl !== undefined) return { kind: "remote", url: flags.hostUrl };
  const home = flags.home ?? env["NYTE_HOME"] ?? join(homedir(), ".nyte");

  return { kind: "local", home, socket: join(home, "server", "nyte.sock") };
}

export function dialer(endpoint: Endpoint): Dial {
  if (endpoint.kind === "local") return localSocket(endpoint.socket);
  const url = new URL("/api/control", endpoint.url);
  url.protocol = url.protocol === "http:" ? "ws:" : "wss:";

  return () => new WebSocket(url);
}
