import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants, cp, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { promisify } from "node:util";

const execute = promisify(execFile);

/**
 * Copies the file or folder `source` to `target`, which must not exist. On macOS it clones, so the
 * copy takes no disk until one side changes. Where the volume can't clone, or `target` is on
 * another volume, it writes a full copy. A folder keeps its symbolic links as they are.
 *
 * The copy never carries the quarantine of a downloaded app, which Node's `copyFile` drops too and
 * a clone would keep.
 */
export async function cloneTree(source: string, target: string): Promise<void> {
  // WARNING: Node's COPYFILE_FICLONE writes every byte on macOS; only cp -c clones there.
  if (process.platform === "darwin") {
    try {
      await execute("/bin/cp", ["-c", "-R", source, target]);
      await execute("/bin/chmod", ["-R", "u+w", target]);
      await execute("/usr/bin/xattr", ["-d", "-r", "-s", "com.apple.quarantine", target]);

      return;
    } catch {
      await removeTree(target);
    }
  }

  await cp(source, target, {
    recursive: true,
    verbatimSymlinks: true,
    mode: constants.COPYFILE_FICLONE,
  });
}

/** Removes `path` and everything in it, read-only folders included. A missing `path` is fine. */
export async function removeTree(path: string): Promise<void> {
  try {
    await rm(path, { recursive: true, force: true });
  } catch {
    await execute("/bin/chmod", ["-R", "u+rwX", path]);
    await rm(path, { recursive: true, force: true });
  }
}

/**
 * Returns a new name beside `path` to build it under, or to move it to before removing it. The name
 * carries this process's ID, so {@link heldTemporary} can tell whether anyone still works on it.
 */
export function temporaryBeside(path: string): string {
  return `${path}.${String(process.pid)}.${randomUUID()}.tmp`;
}

/** Reports whether `name` came from {@link temporaryBeside} in a process that still runs. */
export function heldTemporary(name: string): boolean {
  const pid = /\.(\d+)\.[\da-f-]{36}\.tmp$/u.exec(name)?.[1];

  if (pid === undefined) return false;

  try {
    return process.kill(Number(pid), 0);
  } catch {
    return false;
  }
}

/** Removes the temporaries that a launch cut short left in `directory`. Never rejects. */
export async function removeLeftovers(directory: string): Promise<void> {
  try {
    for (const name of await readdir(directory)) {
      if (name.endsWith(".tmp") && !heldTemporary(name)) await removeTree(join(directory, name));
    }
  } catch (cause) {
    console.error(`Couldn't remove what an earlier launch left in ${directory}`, cause);
  }
}

/** Moves `path` aside and then removes it, so a removal cut short never leaves half of it there. */
export async function removeWhole(path: string): Promise<void> {
  const aside = temporaryBeside(path);

  await rename(path, aside).catch(() => undefined);
  await removeTree(path);
  await removeTree(aside);
}
