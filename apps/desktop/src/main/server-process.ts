import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import type { Connection } from "@nyte-ai/sdk/connect";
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

function failureReason(stderr: string): string {
  const [, headline] = /^(?:Error:|✗) +(.+)$/mu.exec(stderr) ?? [];

  return (headline ?? stderr.trim()).replace("answer server.stop", "answer");
}

/** Resolves to false when an option kept the server from stopping, or nyte is too old to have it. */
export function runServer(
  command: ServerCommand,
  verb: "start" | "restart" | "stop",
  ...options: readonly ("--if-saved" | "--if-safe" | "--force")[]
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
        else reject(new Error(failureReason(stderr) || error.message, { cause: error }));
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

/** Restarts a server, and ends its process first when it doesn't answer. */
export async function restartServer(command: ServerCommand): Promise<void> {
  const { state } = await serverStatus(command);

  if (state !== "unresponsive") await runServer(command, "restart");
  else if (!(await runServer(command, "restart", "--force"))) {
    throw new Error("The Nyte server isn't responding, and this version of nyte can't end it.");
  }
}

/** A server that stops takes its socket away. One that crashed leaves it, with nobody listening. */
export async function serverCrashed(command: ServerCommand, socketPath: string): Promise<boolean> {
  return existsSync(socketPath) && (await serverStatus(command)).state === "stopped";
}

const REVIVE_EVERY_MS = 60_000;

/** Starts a server again that ended without being stopped, at most once a minute. */
export function reviveServer(
  { state }: Pick<Connection, "state">,
  { crashed, start }: { readonly crashed: () => Promise<boolean>; readonly start: () => unknown },
): void {
  let open = state.get().kind === "open";
  let revivedAt = -Infinity;
  let waiting: ReturnType<typeof setTimeout> | undefined;

  const revive = async (): Promise<void> => {
    if (!(await crashed()) || state.get().kind === "open") return;
    revivedAt = Date.now();
    start();
  };

  state.subscribe(() => {
    const was = open;

    open = state.get().kind === "open";
    if (open) clearTimeout(waiting);
    if (!was || state.get().kind !== "away") return;
    waiting = setTimeout(
      () => void revive().catch(() => undefined),
      Math.max(0, revivedAt + REVIVE_EVERY_MS - Date.now()),
    );
  });
}

export type ServerStart =
  | { readonly kind: "running"; readonly status: ServerStatus }
  | { readonly kind: "failed"; readonly message: string };

export function drifted(status: ServerStatus): boolean {
  return status.state === "running" && status.build !== status.thisBuild;
}

/** `nyte server start` leaves a running server alone, so it goes first and the status only explains. */
export async function ensureServer(command: ServerCommand): Promise<ServerStart> {
  try {
    await runServer(command, "start");

    return { kind: "running", status: await serverStatus(command) };
  } catch (cause) {
    const status = await serverStatus(command).catch(() => undefined);

    return {
      kind: "failed",
      message:
        status?.state === "unresponsive"
          ? `The Nyte server in ${command.nyteHome} isn't responding, or the old Nyte app's host holds its socket. Restart it in Settings.`
          : errorMessage(cause),
    };
  }
}

/** Gives a server whose engine can't start another Electron, unless a restart would lose work. */
export async function replaceRuntime(command: ServerCommand): Promise<void> {
  const status = await serverStatus(command);

  if (status.state !== "running" || drifted(status) || status.engine === "connected") return;
  await runServer(command, "restart", "--if-safe");
}

export async function retireServer(command: ServerCommand, within = 10_000): Promise<void> {
  const deadline = Date.now() + within;

  while (Date.now() < deadline) {
    const status = await serverStatus(command).catch(() => undefined);

    if (status === undefined || status.state === "stopped") return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
