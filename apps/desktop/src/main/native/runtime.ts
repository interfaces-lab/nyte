import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { cloneTree } from "./clone.ts";

const execute = promisify(execFile);

export async function stageRuntime(options: {
  readonly executable: string;
  readonly staged: string;
}): Promise<string> {
  if (process.platform !== "darwin") return options.executable;
  const runtime = join(dirname(options.staged), "runtime");
  const program = join("MacOS", basename(options.executable));
  const executable = join(runtime, "Contents", program);

  try {
    if (!existsSync(runtime)) {
      const temporary = `${runtime}.tmp`;
      const target = join(temporary, "Contents");

      await rm(temporary, { recursive: true, force: true });
      await mkdir(join(target, "MacOS"), { recursive: true });

      // WARNING: Info.plist is part of the executable's signature; macOS kills the clone without it.
      for (const part of ["Info.plist", "Frameworks", program]) {
        await cloneTree(join(dirname(dirname(options.executable)), part), join(target, part));
      }
      await rename(temporary, runtime);
    }
    await execute(executable, ["-p", "process.versions.node"], {
      env: { ELECTRON_RUN_AS_NODE: "1" },
      killSignal: "SIGKILL",
      timeout: 30_000,
    });

    return executable;
  } catch (cause) {
    console.error(
      `Couldn't run the server's engine from ${runtime}, so it runs from ${options.executable}`,
      cause,
    );

    return options.executable;
  }
}
