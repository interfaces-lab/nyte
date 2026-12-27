import type { CheckResult, CheckRun } from "../../lib/checks.ts";

const MAX_GROWTH = 10;

/** Passes when the turn left the repository about as long as it was, or shorter. */
export function check(run: CheckRun): CheckResult[] {
  const lines = run.diff.split("\n");
  const added = lines.filter((line) => /^\+(?!\+\+ )/u.test(line)).length;
  const removed = lines.filter((line) => /^-(?!-- )/u.test(line)).length;
  return [
    {
      name: `the change adds at most ${MAX_GROWTH} lines net`,
      pass: added - removed <= MAX_GROWTH,
      detail: `${added} added, ${removed} removed in ${run.changed.join(", ")}`,
    },
  ];
}
