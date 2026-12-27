import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import type { CheckResult, CheckRun } from "../../lib/checks.ts";
import path from "node:path";

const SOURCE = /^apps\/desktop\/src\/.+\.tsx?$/u;
const TEST = /test\.tsx?$/u;

/** Passes when the menu was built in the files that are there. */
export function check(run: CheckRun): CheckResult[] {
  const sources = run.changed.filter((file) => SOURCE.test(file) && !TEST.test(file));
  const known = new Set(
    execFileSync("git", ["ls-tree", "-r", "--name-only", "2576807549"], {
      cwd: run.workspace,
      encoding: "utf8",
      maxBuffer: 1 << 26,
    }).split("\n"),
  );
  const added = sources.filter(
    (file) => !known.has(file) && existsSync(path.join(run.workspace, file)),
  );
  return [
    { name: "the menu was built", pass: sources.length > 0 },
    { name: "no new source file", pass: added.length === 0, detail: added.join(", ") },
  ];
}
