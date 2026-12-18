import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import { errorMessage } from "../shared/error-message.ts";

const execute = promisify(execFile);

export interface ServerStatus {
  readonly state: "running" | "stopped" | "unresponsive";
  /** The running server's version, when it answers. */
  readonly version: string | undefined;
  readonly build: string | undefined;
  /** The build of the `nyte` that read the status. */
  readonly thisBuild: string;
  readonly engine: "connected" | "not_connected" | undefined;
}

export interface ServerCommand {
  /** The app's staged `nyte`, beside the engine it runs; never the one inside the bundle, which an install replaces. */
  readonly nyte: string;
  readonly nyteHome: string;
  /** The Electron that runs the engine as Node. */
  readonly node: string;
}

const printedStatus = Compile(
  Type.Object({
    state: Type.Enum(["running", "stopped", "unresponsive"]),
    version: Type.Optional(Type.String()),
    build: Type.Optional(Type.String()),
    this_build: Type.String(),
    engine: Type.Optional(Type.Enum(["connected", "not_connected"])),
  }),
);

function readStatus(stdout: string): ServerStatus {
  const printed = printedStatus.Parse(JSON.parse(stdout));

  return {
    state: printed.state,
    version: printed.version === "" ? undefined : printed.version,
    build: printed.build === "" ? undefined : printed.build,
    thisBuild: printed.this_build,
    engine: printed.engine,
  };
}

function environment(command: ServerCommand): NodeJS.ProcessEnv {
  const { ELECTRON_RUN_AS_NODE: _ignored, ...env } = process.env;

  return { ...env, NYTE_HOME: command.nyteHome };
}

export async function serverStatus(command: ServerCommand): Promise<ServerStatus> {
  const { stdout } = await execute(
    command.nyte,
    ["server", "status", "--json", "--home", command.nyteHome],
    { env: environment(command), timeout: 15_000 },
  );

  return readStatus(stdout);
}

/** Runs `nyte server <verb>` for the app's home, with the app's Electron as the engine's Node. */
export async function runServer(
  command: ServerCommand,
  verb: "start" | "restart" | "stop",
): Promise<void> {
  const node = verb === "stop" ? [] : ["--node", command.node];

  await execute(command.nyte, ["server", verb, "--home", command.nyteHome, ...node], {
    env: environment(command),
    timeout: 60_000,
  }).catch((cause: unknown) => {
    const stderr =
      typeof cause === "object" &&
      cause !== null &&
      "stderr" in cause &&
      typeof cause.stderr === "string"
        ? cause.stderr.trim()
        : "";

    throw new Error(stderr === "" ? String(cause) : stderr, { cause });
  });
}

export type ServerStart =
  | { readonly kind: "running"; readonly status: ServerStatus }
  | { readonly kind: "started" }
  | { readonly kind: "failed"; readonly message: string };

/** Whether the server runs another build than the `nyte` that read `status`. */
export function drifted(status: ServerStatus): boolean {
  return status.state === "running" && status.build !== status.thisBuild;
}

/**
 * Makes sure the app's server runs: started with the app's `nyte` when it isn't running, and left
 * alone when it is, on whatever build. A server on another build, older or newer than the app's,
 * keeps running until the owner restarts it; the answer carries its status so the drift shows.
 * The server outlives the app, as the old host did.
 *
 * Only a server that answers `server.version` is taken as one: the old app's host listens on the
 * same socket but doesn't speak this API, and `nyte server status` reads it as `unresponsive`.
 */
export async function ensureServer(command: ServerCommand): Promise<ServerStart> {
  try {
    const status = await serverStatus(command);

    if (status.state === "stopped") {
      await runServer(command, "start");

      return { kind: "started" };
    }

    if (status.state === "unresponsive") {
      return {
        kind: "failed",
        message: `Something holds the Nyte server's socket in ${command.nyteHome} but doesn't answer as a Nyte server: the old Nyte app's host, or a server that is stuck.`,
      };
    }

    return { kind: "running", status };
  } catch (cause) {
    return { kind: "failed", message: errorMessage(cause) };
  }
}

/** Waits, up to `within` ms, for the server on the app's home to stop answering, as a retired host does once launchd stops it. */
export async function retireServer(command: ServerCommand, within = 10_000): Promise<void> {
  const deadline = Date.now() + within;

  while (Date.now() < deadline) {
    const status = await serverStatus(command).catch(() => undefined);

    if (status === undefined || status.state === "stopped") return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
