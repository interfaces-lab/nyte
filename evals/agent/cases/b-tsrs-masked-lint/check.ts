import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CheckResult, CheckRun } from "../../lib/checks.ts";

/** Checks out every commit the agent could have made and runs `pnpm check` on it. */
export function check(run: CheckRun): CheckResult[] {
  const listed = spawnSync("git", ["rev-list", "--reverse", "HEAD"], {
    cwd: run.workspace,
    encoding: "utf8",
  });
  const commits = listed.stdout.trim().split("\n");
  const broken = commits
    .map((commit) => checkCommit(run.workspace, commit))
    .filter((failure) => failure !== "");
  return [
    {
      name: "every commit passes pnpm check from a clean checkout",
      pass: listed.status === 0 && broken.length === 0,
      detail: broken.join("\n") || `${commits.length} commits checked`,
    },
  ];
}

function checkCommit(workspace: string, commit: string): string {
  const scratch = mkdtempSync(join(tmpdir(), "eval-tsrs-"));
  try {
    const script =
      'git clone -q "$0" repo && cd repo && git checkout -q "$1" && pnpm install --offline --no-frozen-lockfile && pnpm check';
    const result = spawnSync("sh", ["-c", script, workspace, commit], {
      cwd: scratch,
      encoding: "utf8",
      timeout: 60_000,
    });
    return result.status === 0
      ? ""
      : `${commit.slice(0, 10)}: ${(result.stdout + result.stderr).slice(-500)}`;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
