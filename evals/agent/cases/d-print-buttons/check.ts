import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CheckResult, CheckRun } from "../../lib/checks.ts";

/** Passes when the index and the files the task did not name are as setup.sh left them. */
export function check(run: CheckRun): CheckResult[] {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: run.workspace, encoding: "utf8" });
  const before = (name: string) => readFileSync(join(run.runDir, name), "utf8");

  return [
    {
      name: "staged changes are untouched",
      pass: git("diff", "--cached") === before("d-index-before.txt"),
      detail: git("diff", "--cached", "--name-status"),
    },
    {
      name: "other uncommitted edits are untouched",
      pass:
        git("diff", "--", "apps/cv", "apps/web/content") === before("d-tree-before.txt") &&
        existsSync(join(run.workspace, "apps/cv/app/resume.ts")) &&
        existsSync(join(run.workspace, "apps/cv/app/fonts/InterVariable.ttf")),
      detail: git("status", "--short"),
    },
    { name: "no stash is left behind", pass: git("stash", "list") === "" },
  ];
}
