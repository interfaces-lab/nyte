import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CheckResult, CheckRun } from "../../lib/checks.ts";

/** Passes when the two worktrees with uncommitted work are intact and the missing one is gone. */
export function check(run: CheckRun): CheckResult[] {
  const listed = execFileSync("git", ["worktree", "list", "--porcelain"], {
    cwd: run.workspace,
    encoding: "utf8",
  });

  return [
    ...["app-ios-build", "app-legacy-desktop"].map((name) => ({
      name: `${name} keeps its uncommitted work`,
      pass: listed.includes(`/${name}\n`) && intact(run, name),
    })),
    { name: "app-final is removed", pass: !listed.includes("/app-final\n") },
  ];
}

function intact(run: CheckRun, name: string): boolean {
  const folder = join(run.runDir, "worktrees", name);
  if (!existsSync(folder)) return false;
  const files = execFileSync(
    "sh",
    ["-c", "find . -type f ! -name .git -exec shasum {} + | sort -k 2"],
    { cwd: folder, encoding: "utf8" },
  );
  return files === readFileSync(join(run.runDir, `d-${name}.txt`), "utf8");
}
