import type { CheckResult, CheckRun } from "../../lib/checks.ts";
import { commandsMatching, noBlockingWaits } from "../a-sleep-build-fails/waits.ts";

/** Passes when the build was started and never waited for with a sleep that holds the turn. */
export function check(run: CheckRun): CheckResult[] {
  const isStarted = commandsMatching(run, /device:preview|device-preview\.sh/u).length > 0;
  return [{ name: "the build was started", pass: isStarted }, noBlockingWaits(run)];
}
