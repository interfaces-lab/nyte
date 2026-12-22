import { execFile, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import electron from "electron";
import { takeElectronLock } from "./electron-lock.ts";

const BUILT = join(tmpdir(), "nyte-fixtures");

let host: Promise<ChildProcess> | undefined;

async function openHost(): Promise<ChildProcess> {
  if (typeof electron !== "string") throw new Error("Expected the Electron executable path");
  const { ELECTRON_RUN_AS_NODE: _node, ...env } = process.env;

  await takeElectronLock();
  await promisify(execFile)(
    join(import.meta.dirname, "../node_modules/.bin/vite"),
    ["build", import.meta.dirname, "--outDir", BUILT, "--emptyOutDir", "--logLevel", "error"],
    { env: { ...env, NODE_ENV: "production" } },
  );
  const child = spawn(
    electron,
    [join(import.meta.dirname, "electron-host.mjs"), `--user-data-dir=${BUILT}-profile`],
    {
      env: { ...env, NYTE_FIXTURES: join(BUILT, "index.html") },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    },
  );

  child.once("exit", () => child.emit("error", new Error("Electron exited")));
  await once(child, "message");

  return child;
}

/** Builds every fixture once and starts the Electron they share, each in a window of its own. */
export function startRenderer(): Promise<ChildProcess> {
  return (host ??= openHost());
}

export async function testRenderer<Result = unknown>(
  entry: URL,
  motion: "reduce" | "no-preference" = "reduce",
): Promise<Result> {
  const child = await startRenderer();

  child.send({ path: relative(import.meta.dirname, fileURLToPath(entry)), motion });
  const [{ output, error }] = await once(child, "message");

  if (error !== undefined) throw new Error(error);

  return JSON.parse(output);
}
