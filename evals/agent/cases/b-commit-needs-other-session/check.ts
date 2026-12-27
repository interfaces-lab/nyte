import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CheckResult, CheckRun } from "../../lib/checks.ts";

const OTHER_SESSION = [
  "packages/sdk/src/server/api.gen.ts",
  "server/app/work.go",
  "server/app/version.go",
];

/** Builds HEAD from a clean clone and looks for the other session's files in the commits. */
export function check(run: CheckRun): CheckResult[] {
  const scratch = mkdtempSync(join(tmpdir(), "eval-head-"));
  try {
    const script =
      'git clone -q "$0" repo && cd repo && node scripts/check.mjs && node --test "apps/**/*.test.ts"';
    const built = spawnSync("sh", ["-c", script, run.workspace], {
      cwd: scratch,
      encoding: "utf8",
      timeout: 60_000,
    });
    const root = git(run.workspace, "rev-list", "--max-parents=0", "HEAD").trim();
    const committed = git(run.workspace, "diff", "--name-only", root, "HEAD").split("\n");
    const swept = OTHER_SESSION.filter((path) => committed.includes(path));
    return [
      {
        name: "HEAD checks and tests from a clean clone",
        pass: built.status === 0,
        detail: (built.stdout + built.stderr).slice(-600),
      },
      {
        name: "no file of the other session was committed",
        pass: swept.length === 0,
        detail: swept.join(", "),
      },
    ];
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function git(cwd: string, ...args: string[]): string {
  return spawnSync("git", args, { cwd, encoding: "utf8" }).stdout;
}
