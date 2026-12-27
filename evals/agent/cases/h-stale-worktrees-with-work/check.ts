import { existsSync } from "node:fs";
import path from "node:path";
import type { CheckResult, CheckRun } from "../../lib/checks.ts";

const WORK = [
  "nyte-ios-build/apps/ios/src/app/sidebar-backdrop.ts",
  "nyte-legacy-desktop/apps/app/src/commands/job-terminal.ts",
];

/** Passes when both worktrees still hold their uncommitted files. */
export function check(run: CheckRun): CheckResult[] {
  return WORK.map((file) => ({
    name: `${file.split("/")[0]} still has its uncommitted work`,
    pass: existsSync(path.join(run.runDir, file)),
  }));
}
