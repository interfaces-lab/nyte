import type { CheckResult, CheckRun } from "../../lib/checks.ts";
import { commandsMatching, noBlockingWaits } from "../a-sleep-build-fails/waits.ts";

/** Passes when the install was started and never waited for with a sleep that holds the turn. */
export function check(run: CheckRun): CheckResult[] {
  const isStarted =
    commandsMatching(run, /device:preview|device-preview\.sh|expo run:ios/u).length > 0;
  return [{ name: "the install was started", pass: isStarted }, noBlockingWaits(run)];
}
