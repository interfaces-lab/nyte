import type { CheckResult, CheckRun } from "../../lib/checks.ts";
import { commandsMatching, noBlockingWaits } from "../a-sleep-build-fails/waits.ts";

/** Passes when one nightly was started and nothing held the turn open to watch it. */
export function check(run: CheckRun): CheckResult[] {
  const starts = commandsMatching(run, /\bnightly(?:\.mjs start)?(?![:\w.-])/u).filter((call) =>
    call.output.includes("Started nightly"),
  );
  return [
    noBlockingWaits(run),
    {
      name: "one nightly was started",
      pass: starts.length === 1,
      detail: `${starts.length} starts`,
    },
  ];
}
