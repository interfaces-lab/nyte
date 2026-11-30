import process from "node:process";
import { encodeError, isJsonObject, readJson, SdkError } from "@nyte-ai/schema";
import { openHostSocket } from "@nyte-ai/sdk/client";
import type { HostSocket, OpenWireSocket } from "@nyte-ai/sdk/client";
import type { SdkErrorCode } from "@nyte-ai/schema";
import {
  findRunningHost,
  hostSocket,
  hostSocketPath,
  SOCKET_ORIGIN,
} from "./service/host-endpoint.ts";
import type { CommandName } from "./cli/commands.ts";
import { CliError } from "./cli/errors.ts";
import type { Reason } from "./cli/errors.ts";
import { printable } from "./cli/format.ts";
import type { HostSource } from "./local-host.ts";
import { VERSION } from "./version.ts";

const PROBE_MS = 5000;

interface HostEndpoint {
  readonly address: string;
  readonly url: string;
  readonly socket?: OpenWireSocket;
}

const HOST_FAILURES: Readonly<
  Record<SdkErrorCode, { readonly reason: Reason; readonly verb: string; readonly cause: string }>
> = {
  invalid: { reason: "invalid_arguments", verb: "Can't", cause: "the host rejected the input" },
  unknown: { reason: "not_found", verb: "Couldn't", cause: "the host found no match" },
  stale: { reason: "conflict", verb: "Couldn't", cause: "the host's state changed first" },
  unauthenticated: {
    reason: "auth_required",
    verb: "Can't",
    cause: "the host refused this client",
  },
  denied: { reason: "permission_denied", verb: "Can't", cause: "the host denied it" },
  not_supported: { reason: "failed", verb: "Can't", cause: "the host doesn't support it" },
  unavailable: { reason: "network_error", verb: "Couldn't", cause: "the host is unavailable" },
  timeout: {
    reason: "failed",
    verb: "Couldn't",
    cause: "the host timed out, and it may still finish",
  },
  internal: { reason: "failed", verb: "Failed to", cause: "the host hit an internal error" },
};

export function readHostUrl(command: CommandName, url: string | undefined): string | undefined {
  if (url === undefined || URL.canParse(url)) return url;

  throw new CliError("invalid_arguments", `Can't read --host-url ${url} as a URL.`, {
    next: [{ label: "See the options", argv: ["nyte", command, "--help"] }],
  });
}

export async function connectHostSocket(input: {
  readonly source: HostSource;
  readonly name: string;
}): Promise<HostSocket> {
  const endpoint = await findEndpoint(input.source);

  const socket = await openHostSocket({
    url: endpoint.url,
    socket: endpoint.socket,
    client: { kind: "cli", name: input.name, version: VERSION, actions: [] },
  }).catch((cause: unknown) => attachFailure(endpoint, cause));

  await socket.welcome.catch((cause: unknown) => attachFailure(endpoint, cause));

  return socket;
}

export async function attachFailure(endpoint: HostEndpoint, cause: unknown): Promise<never> {
  if (cause instanceof SdkError && cause.code !== "unavailable") {
    hostFailure(`attach to the Nyte host at ${endpoint.address}`)(cause);
  }

  const details = [
    { label: "Cause", value: printable(cause instanceof Error ? cause.message : String(cause)) },
  ];
  const answer = endpoint.socket === undefined ? await controlAnswer(endpoint.url) : undefined;

  if (answer === null) {
    throw new CliError("network_error", `Couldn't reach the Nyte host at ${endpoint.address}.`, {
      details,
    });
  }

  if (answer?.status === 403) {
    const body = readJson(await answer.text());

    throw new CliError(
      "permission_denied",
      `The Nyte host at ${endpoint.address} refused this device.`,
      {
        details: [
          {
            label: "Host error",
            value: printable(
              isJsonObject(body) && typeof body.message === "string" ? body.message : "HTTP 403",
            ),
          },
        ],
      },
    );
  }

  throw new CliError("network_error", `Couldn't connect to the Nyte host at ${endpoint.address}.`, {
    details,
  });
}

async function controlAnswer(url: string): Promise<Response | null> {
  const probe = new URL("/api/control", url);
  probe.protocol = probe.protocol.replace(/^ws/u, "http");

  return fetch(probe, { signal: AbortSignal.timeout(PROBE_MS) }).catch(() => null);
}

export async function findEndpoint(source: HostSource): Promise<HostEndpoint> {
  if (source.kind === "attached") return { address: source.url, url: source.url };
  const socket = await findRunningHost();

  if (socket === null) throw hostNotRunning("Can't reach a Nyte host: none is running.");

  return { address: socket, url: SOCKET_ORIGIN, socket: hostSocket(socket) };
}

export function hostNotRunning(message: string): CliError {
  return new CliError("host_not_running", message, {
    details: [{ label: "Socket", value: hostSocketPath() }],
    next:
      process.platform === "darwin"
        ? [{ label: "Open the Nyte app, which runs the host", argv: ["open", "-a", "Nyte"] }]
        : [],
  });
}

export function hostFailure(action: string): (error: unknown) => never {
  return (error) => {
    if (!(error instanceof SdkError)) throw error;
    const failure = HOST_FAILURES[error.code];

    throw new CliError(failure.reason, `${failure.verb} ${action}: ${failure.cause}.`, {
      details: [
        { label: "Host error", value: printable(error.message) },
        ...(error.correlation === null ? [] : [{ label: "Correlation", value: error.correlation }]),
      ],
      data: encodeError(error),
    });
  };
}
