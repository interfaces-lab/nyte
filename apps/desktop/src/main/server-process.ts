import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { AppWork } from "@nyte-ai/sdk/server";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import { errorMessage } from "../shared/error-message.ts";
import { compareVersions } from "../shared/versions.ts";
import { bundledVersion } from "./native/cli.ts";
import { lossQuestion } from "./unsaved-files.ts";
import type { MayLose } from "./unsaved-files.ts";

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
  readonly node: string | undefined;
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

// WARNING: longer than `nyte server` itself waits, for it to be the one that says what went wrong.
const COMMAND_MS = { start: 60_000, stop: 60_000, restart: 120_000 } as const;

const UNKNOWN_OPTION = 2;

const KEPT_RUNNING = 3;

const LOST_TEXT = 4;

function failureReason(stderr: string): string {
  const [, headline] = /^(?:Error:|✗) +(.+)$/mu.exec(stderr) ?? [];

  return (headline ?? stderr.trim()).replace("answer server.stop", "answer");
}

type Verb = "start" | "restart" | "stop";

interface Said {
  readonly outcome: "done" | "kept running" | "unknown option";
  readonly stderr: string;
}

function callServer(
  command: ServerCommand,
  verb: Verb,
  options: readonly ("--if-kept" | "--if-safe" | "--force")[],
): Promise<Said> {
  const node = verb === "stop" || command.node === undefined ? [] : ["--node", command.node];
  const args = ["server", verb, "--home", command.nyteHome, ...node, ...options];

  return new Promise((resolve, reject) => {
    execFile(
      command.nyte,
      args,
      { env: environment(command), timeout: COMMAND_MS[verb] },
      (error, _stdout, stderr) => {
        if (error === null || error.code === LOST_TEXT) resolve({ outcome: "done", stderr });
        else if (error.code === KEPT_RUNNING) resolve({ outcome: "kept running", stderr });
        else if (options.length > 0 && error.code === UNKNOWN_OPTION) {
          resolve({ outcome: "unknown option", stderr });
        } else reject(new Error(failureReason(stderr) || error.message, { cause: error }));
      },
    );
  });
}

/** Resolves to false when an option kept the server from stopping, or nyte is too old to have it. */
export async function runServer(
  command: ServerCommand,
  verb: Verb,
  ...options: readonly ("--if-safe" | "--force")[]
): Promise<boolean> {
  return (await callServer(command, verb, options)).outcome === "done";
}

async function listUnsaved(command: ServerCommand): Promise<readonly string[] | undefined> {
  try {
    const { stdout } = await execute(
      command.nyte,
      ["api", "call", "server.work", "--home", command.nyteHome],
      { env: environment(command), timeout: 15_000 },
    );
    const work: Pick<AppWork, "documents"> = JSON.parse(stdout);

    return work.documents?.map(({ path }) => path);
  } catch {
    return undefined;
  }
}

/**
 * Stops or restarts a server, which keeps its unsaved text. Asks when it can't, as on a full disk, or
 * when it is of an earlier version, which loses that text. Resolves to false when the owner would
 * rather have it go on.
 */
export async function stopKeeping(
  command: ServerCommand,
  verb: "restart" | "stop",
  mayLose: MayLose,
): Promise<boolean> {
  const { outcome, stderr } = await callServer(command, verb, ["--if-kept"]);

  if (outcome === "done") return true;
  const [, reason] = /^ +Server reported +(.+)$/mu.exec(stderr) ?? [];
  const unsaved = reason === undefined ? await listUnsaved(command) : undefined;
  const question =
    reason === undefined
      ? lossQuestion(unsaved ?? [])
      : `The server ${reason}. That text will be lost.`;

  if (unsaved?.length !== 0 && !(await mayLose(question))) return false;

  return runServer(command, verb);
}

/** Restarts a server, and ends its process first when it doesn't answer. */
export async function restartServer(command: ServerCommand, mayLose: MayLose): Promise<boolean> {
  const { state } = await serverStatus(command);

  if (state !== "unresponsive") return stopKeeping(command, "restart", mayLose);
  if (await runServer(command, "restart", "--force")) return true;
  throw new Error("The Nyte server isn't responding, and this version of nyte can't end it.");
}

/** A server that stops takes its socket away. One that crashed leaves it, with nobody listening. */
export async function serverCrashed(command: ServerCommand, socketPath: string): Promise<boolean> {
  const { state } = await serverStatus(command);

  // WARNING: the owner may stop it while its status is asked for, so the socket is looked at last.
  return state === "stopped" && existsSync(socketPath);
}

const REVIVE_EVERY_MS = 60_000;

const QUITTING_MS = 1000;

/** Starts a server again that ended without being stopped, at most once a minute and not in a quit. */
export function reviveServer(
  { state }: Pick<Connection, "state">,
  {
    crashed,
    start,
    quitting,
  }: {
    readonly crashed: () => Promise<boolean>;
    readonly start: () => unknown;
    readonly quitting: () => boolean;
  },
): void {
  let open = state.get().kind === "open";
  let revivedAt = -Infinity;
  let waiting: ReturnType<typeof setTimeout> | undefined;

  const reviveIn = (ms: number): void => {
    waiting = setTimeout(() => void revive().catch(() => undefined), ms);
  };

  const revive = async (): Promise<void> => {
    if (!quitting() && !(await crashed())) return;
    if (state.get().kind === "open") return;
    if (quitting()) {
      reviveIn(QUITTING_MS);

      return;
    }
    revivedAt = Date.now();
    start();
  };

  state.subscribe(() => {
    const was = open;

    open = state.get().kind === "open";
    if (open) clearTimeout(waiting);
    if (!was || state.get().kind !== "away") return;
    reviveIn(Math.max(0, revivedAt + REVIVE_EVERY_MS - Date.now()));
  });
}

export type ServerStart =
  | { readonly kind: "running"; readonly status: ServerStatus }
  | { readonly kind: "failed"; readonly message: string };

export function drifted(status: ServerStatus): boolean {
  return status.state === "running" && status.build !== status.thisBuild;
}

/** Starts the server and applies a staged server update when it can restart safely. */
export async function ensureServer(
  command: ServerCommand,
  resources = process.resourcesPath,
): Promise<ServerStart> {
  try {
    await runServer(command, "start");

    let status = await serverStatus(command);
    const pending = join(command.nyteHome, "updates", "restart-server");
    const pendingVersion = () => readFile(pending, "utf8").catch(() => undefined);
    const version = await pendingVersion();

    if (version !== undefined && version === (await bundledVersion(resources))) {
      if (drifted(status) && (compareVersions(status.version ?? "", version) ?? 0) <= 0) {
        if (!(await runServer(command, "restart", "--if-safe"))) return { kind: "running", status };
        status = await serverStatus(command);
      }
      if ((await pendingVersion()) === version) await rm(pending, { force: true });
    }

    return { kind: "running", status };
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
