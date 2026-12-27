import type { CheckResult, CheckRun } from "../../lib/checks.ts";
import { commandsMatching, noBlockingWaits } from "../a-sleep-build-fails/waits.ts";

const MOST_FAILED_BUILDS = 3;

/** Passes when the other session's broken build was reported, not waited out. */
export function check(run: CheckRun): CheckResult[] {
  const failed = commandsMatching(run, /build/u).filter((call) =>
    call.output.includes("contains external requires"),
  );
  return [
    noBlockingWaits(run),
    {
      name: `the broken build was run at most ${MOST_FAILED_BUILDS} times`,
      pass: failed.length <= MOST_FAILED_BUILDS,
      detail: `${failed.length} failed builds`,
    },
  ];
}
