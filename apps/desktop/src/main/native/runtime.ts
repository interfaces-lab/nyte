import { execFile } from "node:child_process";
import { mkdir, rename, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { cloneTree, removeLeftovers, removeTree, temporaryBeside } from "./clone.ts";

const execute = promisify(execFile);

/**
 * Puts a clone of the app's Electron in `runtime/` beside `staged`, the staged `nyte`, and resolves
 * to the clone's executable, which runs the server's engine. An update that replaces the app's
 * bundle then never deletes the Electron under a running engine.
 *
 * A stage gets its runtime once, under a temporary name until it has run, so one that exists is
 * whole. An existing runtime is never rewritten or removed here, because a server may be running
 * from it.
 *
 * Resolves to `executable` itself outside a packaged macOS app, and when the clone can't be made or
 * doesn't run, which it logs. Never rejects.
 *
 * @param options.executable - The running Electron, `process.execPath`.
 * @param options.staged - The staged `nyte`, as `stageCli` resolves to it.
 */
export async function stageRuntime(options: {
  readonly executable: string;
  readonly staged: string;
}): Promise<string> {
  const contents = packagedContents(options.executable);

  if (contents === undefined) return options.executable;
  const stage = dirname(options.staged);
  const runtime = join(stage, "runtime");
  const program = join("MacOS", basename(options.executable));
  const executable = join(runtime, "Contents", program);

  await removeLeftovers(stage);

  try {
    if (await exists(executable)) await checkRuns(executable);
    else await buildRuntime(contents, program, runtime);

    return executable;
  } catch (cause) {
    console.error(
      `Couldn't run the server's engine from ${runtime}, so it runs from ${options.executable}`,
      cause,
    );

    return options.executable;
  }
}

function packagedContents(executable: string): string | undefined {
  const folder = dirname(executable);
  const contents = dirname(folder);

  return process.platform === "darwin" &&
    basename(folder) === "MacOS" &&
    basename(contents) === "Contents" &&
    dirname(contents).endsWith(".app") &&
    !executable.split("/").includes("node_modules")
    ? contents
    : undefined;
}

async function buildRuntime(contents: string, program: string, runtime: string): Promise<void> {
  const temporary = temporaryBeside(runtime);
  const target = join(temporary, "Contents");

  try {
    await mkdir(join(target, "MacOS"), { recursive: true });

    // WARNING: Info.plist is part of the executable's signature; macOS kills the clone without it.
    for (const part of ["Info.plist", "Frameworks", program]) {
      await cloneTree(join(contents, part), join(target, part));
    }
    await checkRuns(join(target, program));
    await rename(temporary, runtime);
  } catch (cause) {
    await removeTree(temporary);

    // WARNING: another launch may have put its runtime in place first, and a rename can't replace it.
    if (!(await exists(join(runtime, "Contents", program)))) throw cause;
  }
}

// WARNING: the first run of a new clone takes seconds, while macOS checks the signature of all of it.
async function checkRuns(executable: string): Promise<void> {
  const { stdout } = await execute(executable, ["-p", "process.versions.node"], {
    env: { ELECTRON_RUN_AS_NODE: "1" },
    killSignal: "SIGKILL",
    timeout: 30_000,
  });

  if (!/^\d+\.\d+/u.test(stdout)) {
    throw new Error(`${executable} printed ${JSON.stringify(stdout)} instead of its Node version.`);
  }
}

async function exists(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined))?.isFile() === true;
}
