import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Dial, SavedHost } from "@nyte-ai/sdk/connect";
import { connect, ServerError } from "@nyte-ai/sdk/server";
import type { Result, Server } from "@nyte-ai/sdk/server";
import { localSocket } from "@nyte-ai/sdk/server/node";
import { CliError } from "../cli/errors.ts";
import { printable } from "../cli/report.ts";
import { fileHostStore, hostsPath, normalizeAddress } from "./hosts.ts";
import type { HostStore } from "./hosts.ts";

/**
 * Where the server is. A remote one names the host this Mac paired with when it knows it, so a
 * different server answering at its address is refused.
 */
export type Endpoint =
  | { readonly kind: "local"; readonly home: string; readonly socket: string }
  | { readonly kind: "remote"; readonly url: string; readonly host: SavedHost | null };

const CONNECT_TIMEOUT_MS = 10_000;

export function resolveEndpoint(
  flags: { readonly home?: string; readonly host?: string; readonly hostUrl?: string },
  env: Readonly<Record<string, string | undefined>>,
  hosts: HostStore = fileHostStore(hostsPath(env)),
): Endpoint {
  if (flags.host !== undefined) {
    const host = hosts.find(flags.host);

    if (host === undefined) {
      throw new CliError(
        "not_found",
        `This Mac hasn't paired with a server called ${printable(flags.host)}.`,
        {
          next: [{ label: "Pair with it", argv: ["nyte", "--host-url", "<URL>"] }],
        },
      );
    }

    return remoteEndpoint(host);
  }

  if (flags.hostUrl !== undefined) {
    const url = normalizeAddress(flags.hostUrl) ?? flags.hostUrl.trim().replace(/\/+$/u, "");

    return { kind: "remote", url, host: hosts.find(url) ?? null };
  }

  const envHome = env["NYTE_HOME"];
  const home =
    flags.home ?? (envHome !== undefined && envHome !== "" ? envHome : join(homedir(), ".nyte"));

  return { kind: "local", home, socket: join(home, "server", "nyte.sock") };
}

export function remoteEndpoint(host: SavedHost): Endpoint {
  return { kind: "remote", url: host.address, host };
}

/** The server's address with `path`, on the WebSocket scheme that goes with it. */
export function socketUrl(address: string, path: string): string {
  const url = new URL(path, address);

  url.protocol = url.protocol === "http:" ? "ws:" : "wss:";

  return url.toString();
}

export function dialer(endpoint: Endpoint): Dial {
  if (endpoint.kind === "local") return localSocket(endpoint.socket);
  const url = socketUrl(endpoint.url, "/api/control?compress=1");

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
 * Opens one live connection for one-shot commands (`nyte -p`), auto-starting a local server when
 * needed and verifying a remote server's pinned ID before returning both the server and its
 * `server.version` answer (avoiding a throwaway probe connection and a duplicate version RPC).
 */
export async function openReachableServer(
  endpoint: Endpoint,
  env: Readonly<Record<string, string | undefined>>,
  signal?: AbortSignal,
): Promise<{ readonly server: Server; readonly version: Result<"server.version"> }> {
  const attempt = async (): Promise<
    | { readonly ok: true; readonly server: Server; readonly version: Result<"server.version"> }
    | { readonly ok: false; readonly error: CliError; readonly retryLocal: boolean }
  > => {
    const server = connect(dialer(endpoint)());
    const timeout = AbortSignal.timeout(CONNECT_TIMEOUT_MS);
    const callSignal = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);

    try {
      const version = await server.call("server.version", {}, { signal: callSignal });

      if (endpoint.kind === "remote" && endpoint.host !== null && version.id !== endpoint.host.id) {
        server.close();

        return {
          ok: false,
          retryLocal: false,
          error: new CliError(
            "conflict",
            `Another server answered at ${endpoint.url}, not ${printable(endpoint.host.name)}.`,
            {
              next: [{ label: "Pair with it again", argv: ["nyte", "--host-url", endpoint.url] }],
            },
          ),
        };
      }

      return { ok: true, server, version };
    } catch (cause) {
      server.close();

      if (signal?.aborted === true) {
        return {
          ok: false,
          retryLocal: false,
          error: new CliError("canceled", "Canceled before connecting to the Nyte server."),
        };
      }

      if (endpoint.kind === "remote" && cause instanceof ServerError && cause.code === "denied") {
        return {
          ok: false,
          retryLocal: false,
          error: new CliError(
            "auth_required",
            `This Mac isn't paired with the Nyte server at ${endpoint.url}.`,
            {
              next: [{ label: "Pair with it", argv: ["nyte", "--host-url", endpoint.url] }],
            },
          ),
        };
      }

      const message =
        timeout.aborted
          ? "timed out waiting for an answer"
          : cause instanceof Error
            ? cause.message
            : String(cause);

      return {
        ok: false,
        retryLocal: endpoint.kind === "local",
        error: serverNotRunning(endpoint, message),
      };
    }
  };

  const first = await attempt();

  if (first.ok) return { server: first.server, version: first.version };
  const nyte = env["NYTE_EXECUTABLE"];

  if (!first.retryLocal || endpoint.kind !== "local" || nyte === undefined || nyte === "") {
    throw first.error;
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

  const second = await attempt();

  if (!second.ok) throw second.error;

  return { server: second.server, version: second.version };
}

export async function reachServer(
  endpoint: Endpoint,
  env: Readonly<Record<string, string | undefined>>,
  signal?: AbortSignal,
): Promise<void> {
  const { server } = await openReachableServer(endpoint, env, signal);

  server.close();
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
