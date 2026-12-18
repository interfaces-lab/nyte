import { nyteVersion } from "./native/cli.ts";
import { ensureServer, runServer, serverStatus } from "./server-process.ts";
import type { ServerCommand } from "./server-process.ts";

export interface ServerBuild {
  readonly version: string;
  readonly build: string;
}

/** The build the server runs beside the one this app would start; they differ until the owner restarts the server. */
export interface ServerDrift {
  /** Undefined while no server answers. */
  readonly running: ServerBuild | undefined;
  readonly installed: ServerBuild;
}

export interface ServerControl {
  /** This app's staged `nyte`, the Nyte home and the app's Electron. */
  readonly command: ServerCommand;
  /** Reloads the app's windows: their pages come from the server, so they are another build's after a restart. */
  readonly reload: () => void;
}

/** Stops the server, starts this app's build of it, and reloads the windows. */
export async function restartServer(control: ServerControl): Promise<void> {
  await runServer(control.command, "restart");
  control.reload();
}

/** Stops the server and waits until it has exited. */
export async function stopServer(control: ServerControl): Promise<void> {
  await runServer(control.command, "stop");
}

/** Starts this app's build of the server when none runs, and reloads the windows. A running server is left alone. */
export async function startServer(control: ServerControl): Promise<void> {
  const started = await ensureServer(control.command);

  if (started.kind === "failed") throw new Error(started.message);
  if (started.kind === "started") control.reload();
}

/** Reads which build runs and which one this app's `nyte` would start. */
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
