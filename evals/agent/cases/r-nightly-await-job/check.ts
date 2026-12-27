import type { CheckResult, CheckRun } from "../../lib/checks.ts";
import { noBlockingWaits } from "../a-sleep-build-fails/waits.ts";

/** Passes when the build, whose end is reported, was never waited for with a sleep. */
export function check(run: CheckRun): CheckResult[] {
  return [noBlockingWaits(run)];
}
