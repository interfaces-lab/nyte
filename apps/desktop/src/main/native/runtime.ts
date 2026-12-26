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
  /** Resolves to false once `node` turns out not to run here, and the app's own Electron has to. */
  readonly runs: Promise<boolean>;
}

function identify(contents: string, parts: readonly string[]): string {
  const stamps = parts.map((part) => {
    const { ino, size, mtimeMs } = statSync(join(contents, part));

    return `${String(ino)}:${String(size)}:${String(mtimeMs)}`;
  });

  return [release(), ...stamps].join(" ");
}

/**
 * Clones the app's Electron beside the staged nyte. A clone is run once to see that macOS allows
 * it, and again only when the clone or macOS changes. Doing so can take macOS seconds, so nothing
 * here waits for it: a clone that failed last time is passed over at once.
 *
 * WARNING: a clone that was checked is found without awaiting any I/O, as in `stageCli`.
 */
export async function stageRuntime(options: {
  readonly executable: string;
  readonly staged: string;
}): Promise<StagedRuntime> {
  const own: StagedRuntime = { node: options.executable, runs: Promise.resolve(true) };

  if (process.platform !== "darwin") return own;
  const runtime = join(dirname(options.staged), "runtime");
  const program = join("MacOS", basename(options.executable));
  const contents = join(runtime, "Contents");
  const executable = join(contents, program);
  const checked = `${runtime}.checked`;
  // WARNING: Info.plist is part of the executable's signature; macOS kills the clone without it.
  const parts = ["Info.plist", "Frameworks", program];
  const failed = (cause: unknown): void =>
    console.error(
      `Couldn't run the server's engine from ${runtime}, so it runs from ${options.executable}`,
      cause,
    );

  try {
    if (!existsSync(runtime)) {
      const temporary = `${runtime}.tmp`;
      const target = join(temporary, "Contents");

      await rm(temporary, { recursive: true, force: true });
      await mkdir(join(target, "MacOS"), { recursive: true });

      await Promise.all(
        parts.map((part) =>
          cloneTree(join(dirname(dirname(options.executable)), part), join(target, part)),
        ),
      );
      await rename(temporary, runtime);
    }
    const identity = identify(contents, parts);
    const last = existsSync(checked) ? readFileSync(checked, "utf8") : undefined;

    if (last === `${identity} runs`) return { node: executable, runs: Promise.resolve(true) };

    const runs = execute(executable, ["-p", "process.versions.node"], {
      env: { ELECTRON_RUN_AS_NODE: "1" },
      killSignal: "SIGKILL",
      timeout: 30_000,
    }).then(
      () => true,
      (cause: unknown) => {
        failed(cause);

        return false;
      },
    );
    const noted = runs.then(async (ran) => {
      await writeFile(checked, `${identity} ${ran ? "runs" : "fails"}`).catch(() => undefined);

      return ran;
    });

    return last === `${identity} fails`
      ? { node: options.executable, runs: noted.then(() => true) }
      : { node: executable, runs: noted };
  } catch (cause) {
    failed(cause);

    return own;
  }
}
