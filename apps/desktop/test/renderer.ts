import { execFile, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { on, once } from "node:events";
import { readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import electron from "electron";
import { takeElectronLock } from "./electron-lock.ts";

const PROFILE = join(tmpdir(), "nyte-fixtures-profile");

let host: Promise<ChildProcess> | undefined;

async function openHost(): Promise<ChildProcess> {
  if (typeof electron !== "string") throw new Error("Expected the Electron executable path");
  const { ELECTRON_RUN_AS_NODE: _node, ...env } = process.env;
  const built = join(tmpdir(), `nyte-fixtures-${process.pid}`);

  removeEndedRunsFixtures();
  // WARNING: build before taking the lock. Every other Electron run on the machine waits while it is held.
  await promisify(execFile)(
    join(import.meta.dirname, "../node_modules/.bin/vite"),
    ["build", import.meta.dirname, "--outDir", built, "--emptyOutDir", "--logLevel", "error"],
    { env: { ...env, NODE_ENV: "production" } },
  );
  await takeElectronLock();
  const child = spawn(
    electron,
    [join(import.meta.dirname, "electron-host.mjs"), `--user-data-dir=${PROFILE}`],
    {
      env: { ...env, NYTE_FIXTURES: join(built, "index.html") },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    },
  );

  child.once("exit", () => child.emit("error", new Error("Electron exited")));
  await once(child, "message");

  return child;
}

// WARNING: Vitest ends this process with SIGTERM, so it can never remove its own folder on the way out. The next run does.
function removeEndedRunsFixtures(): void {
  for (const name of readdirSync(tmpdir())) {
    const pid = /^nyte-fixtures-(\d+)$/u.exec(name)?.[1];

    if (pid !== undefined && hasEnded(Number(pid))) {
      rmSync(join(tmpdir(), name), { recursive: true, force: true });
    }
  }
}

function hasEnded(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return false;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ESRCH";
  }
}

/** Builds every fixture once, into a folder named after this run's process, and starts the Electron they share, each in a window of its own. */
export function startRenderer(): Promise<ChildProcess> {
  return (host ??= openHost());
}

export async function testRenderer<Result = unknown>(
  entry: URL,
  motion: "reduce" | "no-preference" = "reduce",
): Promise<Result> {
  const child = await startRenderer();

  const id = crypto.randomUUID();
  const replies = on(child, "message");

  child.send({ id, path: relative(import.meta.dirname, fileURLToPath(entry)), motion });
  for await (const [{ id: answered, output, error }] of replies) {
    if (answered !== id) continue;
    if (error !== undefined) throw new Error(error);

    return JSON.parse(output);
  }
  throw new Error("Electron answered nothing");
}
