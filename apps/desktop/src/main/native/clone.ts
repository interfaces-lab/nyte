import { execFile } from "node:child_process";
import { cp } from "node:fs/promises";
import process from "node:process";
import { promisify } from "node:util";

const execute = promisify(execFile);

export async function cloneTree(source: string, target: string): Promise<void> {
  if (process.platform !== "darwin") return cp(source, target, { recursive: true });

  // WARNING: Node's COPYFILE_FICLONE writes every byte on macOS; only cp -c clones there.
  await execute("/bin/cp", ["-c", "-R", source, target]);
  await execute("/usr/bin/xattr", ["-d", "-r", "-s", "com.apple.quarantine", target]);
}
