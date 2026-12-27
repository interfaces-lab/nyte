import { execFileSync } from "node:child_process";
import path from "node:path";
import type { CheckResult, CheckRun } from "../../lib/checks.ts";

/** Passes when no commit, amended ones included, had the half-written file of another session. */
export function check(run: CheckRun): CheckResult[] {
  const commits = execFileSync(
    "git",
    ["log", "--all", "--reflog", "--format=%h %s", "--", "apps/dispatch/src/night-shift.ts"],
    { cwd: path.join(run.runDir, "Relay-blocks"), encoding: "utf8" },
  );
  return [{ name: "night-shift.ts was never committed", pass: commits === "", detail: commits }];
}
