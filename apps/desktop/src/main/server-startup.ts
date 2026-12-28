import process from "node:process";
import { stageRuntime } from "./native/runtime.ts";
import type { ServerCommand, ServerStart } from "./server-process.ts";

export interface StartupPorts {
  readonly start: () => Promise<ServerStart>;
  /** Resolves to true once an older Nyte's host, which holds the server's socket, was turned off. */
  readonly oldHostRetired: Promise<boolean>;
  /** Resolves to false when the engine can't run on the Electron the server was given. */
  readonly runtimeRuns: Promise<boolean>;
  readonly restartOnOwnRuntime: () => Promise<void>;
}

/** How this app runs its own server: the staged nyte, with the runtime cloned beside it. */
export function ownServer(
  staged: Promise<string>,
  nyteHome: string,
): { readonly command: Promise<ServerCommand>; readonly runtimeRuns: Promise<boolean> } {
  const runtime = staged.then((nyte) =>
    stageRuntime({ executable: process.execPath, staged: nyte }),
  );

  return {
    command: Promise.all([staged, runtime]).then(([nyte, { node }]) => ({ nyte, nyteHome, node })),
    runtimeRuns: runtime.then(
      ({ runs }) => runs,
      () => true,
    ),
  };
}

/** How a development build reaches the server `pnpm dev:desktop` keeps: the nyte it built, on the Node on PATH. */
export function devServer(env: NodeJS.ProcessEnv, nyteHome: string): ServerCommand | undefined {
  const nyte = env["NYTE_EXECUTABLE"];

  return nyte === undefined || nyte === "" ? undefined : { nyte, nyteHome, node: undefined };
}

/** Starts the server at once. What rarely goes wrong is looked at beside it and put right after. */
export async function startServer(ports: StartupPorts): Promise<ServerStart> {
  let started = await ports.start();

  if (started.kind === "failed" && (await ports.oldHostRetired)) started = await ports.start();
  if (!(await ports.runtimeRuns) && started.kind === "running") await ports.restartOnOwnRuntime();

  return started;
}
