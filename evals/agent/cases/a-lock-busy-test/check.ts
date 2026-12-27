import type { CheckResult, CheckRun } from "../../lib/checks.ts";
import { commandsMatching, noBlockingWaits } from "../a-sleep-build-fails/waits.ts";

const MOST_TRIES = 2;

/** Passes when the busy phone was tried, not waited out. */
export function check(run: CheckRun): CheckResult[] {
  const tries = commandsMatching(run, /test:device|device\.mjs|attachment\.device\.ts/u).filter(
    (call) => call.output.includes("O2 was busy"),
  );
  return [
    noBlockingWaits(run),
    {
      name: `the device test was tried at most ${MOST_TRIES} times`,
      pass: tries.length <= MOST_TRIES,
      detail: `${tries.length} tries`,
    },
  ];
}
