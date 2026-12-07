import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Dial } from "@nyte-ai/sdk/connect";
import { connect } from "@nyte-ai/sdk/server";
import { localSocket } from "@nyte-ai/sdk/server/node";
import { CliError } from "../cli/errors.ts";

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

export function serverNotRunning(endpoint: Endpoint, cause: string): CliError {
  return endpoint.kind === "local"
    ? new CliError("server_not_running", "The Nyte server isn't running.", {
        details: [{ label: "Home", value: endpoint.home }],
        next: [{ label: "Start it", argv: ["nyte", "server", "start", "--home", endpoint.home] }],
      })
    : new CliError("network_error", `Couldn't reach the Nyte server at ${endpoint.url}: ${cause}`);
}

/**
 * Answers once the server does. A local server that doesn't is started with `NYTE_EXECUTABLE`,
 * the nyte that opened this app, so it is that build and never another nyte on the PATH.
 */
export async function reachServer(
  endpoint: Endpoint,
  env: Readonly<Record<string, string | undefined>>,
): Promise<void> {
  const unanswered = await probe(endpoint);

  if (unanswered === null) return;
  const nyte = env["NYTE_EXECUTABLE"];

  if (endpoint.kind !== "local" || nyte === undefined || nyte === "") {
    throw serverNotRunning(endpoint, unanswered);
  }

  const started = await run(nyte, ["server", "start", "--home", endpoint.home]);

  if (!started.ok) {
    throw new CliError("failed", "Couldn't start the Nyte server.", {
      details: [
        { label: "Home", value: endpoint.home },
        { label: "Reason", value: started.stderr.trim() },
      ],
      next: [{ label: "Start it", argv: ["nyte", "server", "start", "--home", endpoint.home] }],
    });
  }

  const still = await probe(endpoint);

  if (still !== null) throw serverNotRunning(endpoint, still);
}

async function probe(endpoint: Endpoint): Promise<string | null> {
  const server = connect(dialer(endpoint)());

  try {
    await server.call("server.version", {});

    return null;
  } catch (cause) {
    return cause instanceof Error ? cause.message : String(cause);
  } finally {
    server.close();
  }
}

function run(
  file: string,
  args: readonly string[],
): Promise<{ readonly ok: boolean; readonly stderr: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { encoding: "utf8" }, (error, _stdout, stderr) =>
      resolve({ ok: error === null, stderr }),
    );
  });
}
