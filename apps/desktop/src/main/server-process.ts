import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { AppWork } from "@nyte-ai/sdk/server";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import { errorMessage } from "../shared/error-message.ts";

const execute = promisify(execFile);

export interface ServerStatus {
  readonly state: "running" | "stopped" | "unresponsive";
  readonly version: string | undefined;
  readonly build: string | undefined;
  readonly thisBuild: string;
  readonly engine: "connected" | "not_connected" | undefined;
}

export interface ServerCommand {
  readonly nyte: string;
  readonly nyteHome: string;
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

const UNKNOWN_OPTION = 2;

const KEPT_RUNNING = 3;

/** Resolves to false when an option kept the server from stopping, or nyte is too old to have it. */
export function runServer(
  command: ServerCommand,
  verb: "start" | "restart" | "stop",
  ...options: readonly "--if-saved"[]
): Promise<boolean> {
  const node = verb === "stop" ? [] : ["--node", command.node];
  const args = ["server", verb, "--home", command.nyteHome, ...node, ...options];

  return new Promise((resolve, reject) => {
    execFile(
      command.nyte,
      args,
      { env: environment(command), timeout: 60_000 },
      (error, _stdout, stderr) => {
        if (error === null || error.code === KEPT_RUNNING) resolve(error === null);
        else if (options.length > 0 && error.code === UNKNOWN_OPTION) resolve(false);
        else reject(new Error(stderr.trim() || error.message, { cause: error }));
      },
    );
  });
}

/** Asks for the unsaved documents when nyte lacks `--if-saved`: `install:desktop` keeps an older one. */
export async function stopServerIfSaved(command: ServerCommand): Promise<boolean> {
  if (await runServer(command, "stop", "--if-saved")) return true;
  if ((await serverStatus(command)).state === "stopped") return true;

  const { stdout } = await execute(
    command.nyte,
    ["api", "call", "server.work", "--home", command.nyteHome],
    { env: environment(command), timeout: 15_000 },
  );
  const work: Pick<AppWork, "documents"> = JSON.parse(stdout);

  return work.documents?.length === 0 && runServer(command, "stop");
}

export type ServerStart =
  | { readonly kind: "running"; readonly status: ServerStatus }
  | { readonly kind: "started" }
  | { readonly kind: "failed"; readonly message: string };

export function drifted(status: ServerStatus): boolean {
  return status.state === "running" && status.build !== status.thisBuild;
}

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

export async function retireServer(command: ServerCommand, within = 10_000): Promise<void> {
  const deadline = Date.now() + within;

  while (Date.now() < deadline) {
    const status = await serverStatus(command).catch(() => undefined);

    if (status === undefined || status.state === "stopped") return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
