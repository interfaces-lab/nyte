import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { release } from "node:os";
import { basename, dirname, join } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { cloneTree } from "./clone.ts";

const execute = promisify(execFile);

export interface StagedRuntime {
  readonly node: string;
  readonly runs: Promise<boolean>;
}

interface RuntimeClone {
  readonly runtime: string;
  readonly executable: string;
  readonly parts: readonly string[];
}

/** Clones the app's Electron beside the staged nyte, and names the Electron the server runs on without waiting for macOS to check the clone. */
export async function stageRuntime(options: {
  readonly executable: string;
  readonly staged: string;
}): Promise<StagedRuntime> {
  const own: StagedRuntime = { node: options.executable, runs: Promise.resolve(true) };

  if (process.platform !== "darwin") return own;
  const runtime = join(dirname(options.staged), "runtime");
  const program = join("MacOS", basename(options.executable));
  const clone: RuntimeClone = {
    runtime,
    executable: join(runtime, "Contents", program),
    // WARNING: Info.plist is part of the executable's signature; macOS kills the clone without it.
    parts: ["Info.plist", "Frameworks", program],
  };

  try {
    if (!existsSync(runtime)) await cloneRuntime(options.executable, clone);

    return chooseRuntime(options.executable, clone);
  } catch (cause) {
    logFallback(options.executable, runtime, cause);

    return own;
  }
}

async function cloneRuntime(executable: string, clone: RuntimeClone): Promise<void> {
  const temporary = `${clone.runtime}.tmp`;
  const target = join(temporary, "Contents");

  await rm(temporary, { recursive: true, force: true });
  await mkdir(join(target, "MacOS"), { recursive: true });

  await Promise.all(
    clone.parts.map((part) =>
      cloneTree(join(dirname(dirname(executable)), part), join(target, part)),
    ),
  );
  await rename(temporary, clone.runtime);
}

function chooseRuntime(executable: string, clone: RuntimeClone): StagedRuntime {
  const checked = `${clone.runtime}.checked`;
  const identity = identify(join(clone.runtime, "Contents"), clone.parts);
  const last = existsSync(checked) ? readFileSync(checked, "utf8") : undefined;

  if (last === `${identity} runs`) return { node: clone.executable, runs: Promise.resolve(true) };

  const runs = execute(clone.executable, ["-p", "process.versions.node"], {
    env: { ELECTRON_RUN_AS_NODE: "1" },
    killSignal: "SIGKILL",
    timeout: 30_000,
  }).then(
    () => true,
    (cause: unknown) => {
      logFallback(executable, clone.runtime, cause);

      return false;
    },
  );
  const noted = runs.then(async (ran) => {
    await writeFile(checked, `${identity} ${ran ? "runs" : "fails"}`).catch(() => undefined);

    return ran;
  });

  return last === `${identity} fails`
    ? { node: executable, runs: noted.then(() => true) }
    : { node: clone.executable, runs: noted };
}

function identify(contents: string, parts: readonly string[]): string {
  const stamps = parts.map((part) => {
    const { ino, size, mtimeMs } = statSync(join(contents, part));

    return `${String(ino)}:${String(size)}:${String(mtimeMs)}`;
  });

  return [release(), ...stamps].join(" ");
}

function logFallback(executable: string, runtime: string, cause: unknown): void {
  console.error(
    `Couldn't run the server's engine from ${runtime}, so it runs from ${executable}`,
    cause,
  );
}
