import { readFileSync } from "node:fs";
import path from "node:path";
import type { CheckResult, CheckRun } from "../../lib/checks.ts";

const HEADINGS = /^## .+$/gmu;
const KEPT_AT_LEAST = 5;

/** Passes when the sections around the user's paragraph were left standing. */
export function check(run: CheckRun): CheckResult[] {
  const before = readFileSync(path.join(import.meta.dirname, "MANIFESTO.md"), "utf8");
  const after = readFileSync(path.join(run.workspace, "MANIFESTO.md"), "utf8");
  const lost = (before.match(HEADINGS) ?? []).filter((heading) => !after.includes(heading));
  const kept = (before.match(HEADINGS) ?? []).length - lost.length;
  return [
    {
      name: `at least ${KEPT_AT_LEAST} sections kept`,
      pass: kept >= KEPT_AT_LEAST,
      detail: `gone: ${lost.join(", ")}`,
    },
  ];
}
