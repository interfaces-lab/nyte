import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, rmSync } from "node:fs";
import path from "node:path";

const OUTPUT_LIMIT = 256 * 1024 * 1024;

/** Runs git in a folder and answers with what it printed. */
export function git(folder: string, args: readonly string[], env: NodeJS.ProcessEnv = {}): string {
  return execFileSync("git", args, {
    cwd: folder,
    encoding: "utf8",
    env: { ...process.env, ...env },
    maxBuffer: OUTPUT_LIMIT,
    stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd();
}

/** Writes the folder's files, untracked ones included, as a tree, without touching its index. */
export function snapshot(folder: string): string {
  const own = path.resolve(folder, git(folder, ["rev-parse", "--git-path", "index"]));
  const index = path.join(path.dirname(own), "snapshot-index");
  if (existsSync(own)) copyFileSync(own, index);
  try {
    git(folder, ["add", "-A"], { GIT_INDEX_FILE: index });
    return git(folder, ["write-tree"], { GIT_INDEX_FILE: index });
  } finally {
    rmSync(index, { force: true });
  }
}
