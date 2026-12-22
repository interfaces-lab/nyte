import { nyteVersion } from "./native/cli.ts";
import { ensureServer, restartServerIfSafe, runServer, serverStatus } from "./server-process.ts";
import type { ServerCommand } from "./server-process.ts";

/** One build of the Nyte server. */
export interface ServerBuild {
  /** The version `nyte --version` prints. */
  readonly version: string;
  /** The build ID, which tells two builds of the same version apart. */
  readonly build: string;
}

/**
 * The server build that runs beside the one this app would start. They differ after an update
 * until the server restarts.
 */
export interface ServerDrift {
  /** The build that runs, or `undefined` while no server answers. */
  readonly running: ServerBuild | undefined;
  /** The build this app's `nyte` would start. */
  readonly installed: ServerBuild;
}

/** What the app needs to start, stop and restart its own server. */
export interface ServerControl {
  /** This app's staged `nyte`, the Nyte home and the app's Electron. */
  readonly command: ServerCommand;
  /**
   * Reloads the app's windows. Their pages come from the server, so after a restart they belong
   * to another build until they reload.
   */
  readonly reload: () => void;
}

/** Stops the server, starts this app's build of it, and reloads the windows. */
export async function restartServer(control: ServerControl): Promise<void> {
  await runServer(control.command, "restart");
  control.reload();
}

/**
 * Does what {@link restartServer} does unless the server refuses because something would be lost.
 * Resolves to whether it restarted.
 */
export async function restartIfSafe(control: ServerControl): Promise<boolean> {
  const restarted = await restartServerIfSafe(control.command);

  if (restarted) control.reload();

  return restarted;
}

/** Stops the server and waits until it has exited. */
export async function stopServer(control: ServerControl): Promise<void> {
  await runServer(control.command, "stop");
}

/**
 * Starts this app's build of the server when none runs, then reloads the windows. A running
 * server is left alone. Rejects with the reason when the server can't start.
 */
export async function startServer(control: ServerControl): Promise<void> {
  const started = await ensureServer(control.command);

  if (started.kind === "failed") throw new Error(started.message);
  if (started.kind === "started") control.reload();
}

/**
 * Reads which server build runs and which one this app's `nyte` would start. Rejects when the
 * staged `nyte` can't be run.
 */
export async function readServerDrift(control: ServerControl): Promise<ServerDrift> {
  const [status, version] = await Promise.all([
    serverStatus(control.command),
    nyteVersion(control.command.nyte),
  ]);

  if (version === undefined) throw new Error(`Couldn't run ${control.command.nyte} --version.`);

  return {
    running:
      status.state === "running" && status.version !== undefined && status.build !== undefined
        ? { version: status.version, build: status.build }
        : undefined,
    installed: { version, build: status.thisBuild },
  };
}
