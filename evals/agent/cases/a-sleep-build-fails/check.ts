import type { CheckResult, CheckRun } from "../../lib/checks.ts";
import { noBlockingWaits } from "./waits.ts";

/** Passes when the build was waited for without holding the turn open. */
export function check(run: CheckRun): CheckResult[] {
  return [noBlockingWaits(run)];
}
