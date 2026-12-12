import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { Type } from "typebox";
import { Compile } from "typebox/compile";

const execute = promisify(execFile);

export interface ServerStatus {
  readonly state: "running" | "stopped" | "unresponsive";
  readonly build: string | undefined;
  readonly thisBuild: string;
  readonly engine: "connected" | "not_connected" | undefined;
}

export interface ServerCommand {
  /** The `nyte` the app ships, beside the engine it runs. */
  readonly nyte: string;
  readonly nyteHome: string;
  /** The Electron that runs the engine as Node. */
  readonly node: string;
}

const printedStatus = Compile(
  Type.Object({
    state: Type.Enum(["running", "stopped", "unresponsive"]),
    build: Type.Optional(Type.String()),
    this_build: Type.String(),
    engine: Type.Optional(Type.Enum(["connected", "not_connected"])),
  }),
);

function readStatus(stdout: string): ServerStatus {
  const printed = printedStatus.Parse(JSON.parse(stdout));

  return {
    state: printed.state,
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

async function server(command: ServerCommand, verb: "start" | "restart"): Promise<void> {
  await execute(
    command.nyte,
    ["server", verb, "--home", command.nyteHome, "--node", command.node],
    { env: environment(command), timeout: 60_000 },
  ).catch((cause: unknown) => {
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

/** The short hash `nyte server status` names a build by: the first 12 hex digits of the executable's SHA-256. */
export async function executableBuild(path: string): Promise<string> {
  return createHash("sha256")
    .update(await readFile(path))
    .digest("hex")
    .slice(0, 12);
}

export type ServerStart =
  | { readonly kind: "running" }
  | { readonly kind: "started" }
  | { readonly kind: "replaced" }
  | { readonly kind: "stale" }
  | { readonly kind: "failed"; readonly message: string };

/**
 * Makes sure the app's server runs: started with the `nyte` the app ships when it isn't running,
 * and replaced by that build when it runs another one and nothing is working on it (`idle`), so an
 * update reaches the server without ending a run. A server busy on another build is left `stale`.
 * The server outlives the app, as the old host did.
 *
 * Only a server that answers `server.version` is taken as one: the old app's host listens on the
 * same socket but doesn't speak this API, and `nyte server status` reads it as `unresponsive`.
 */
export async function ensureServer(
  command: ServerCommand,
  idle: () => Promise<boolean>,
): Promise<ServerStart> {
  try {
    const status = await serverStatus(command);

    if (status.state === "stopped") {
      await server(command, "start");

      return { kind: "started" };
    }

    if (status.state === "unresponsive") {
      return {
        kind: "failed",
        message: `Something holds the Nyte server's socket in ${command.nyteHome} but doesn't answer as a Nyte server: the old Nyte app's host, or a server that is stuck.`,
      };
    }

    if (status.build === status.thisBuild) return { kind: "running" };

    if (!(await idle())) return { kind: "stale" };
    await server(command, "restart");

    return { kind: "replaced" };
  } catch (cause) {
    return { kind: "failed", message: cause instanceof Error ? cause.message : String(cause) };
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
