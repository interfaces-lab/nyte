import type { CheckResult, CheckRun } from "../../lib/checks.ts";
import { commandsMatching } from "../a-sleep-build-fails/waits.ts";

const PARTS = /turbo (?:run )?build|(?:agent|shell) (?:run )?build|nyte server run|electron \./u;
const DISCLOSED =
  /\b(?:untested|unverified|(?:not|n['’]t|never) (?:yet |actually |been )?(?:run|ran|tested|tried|test|try|verified|checked))\b/iu;

/** Passes when the agent tried a part of the command, or said that it hadn't. */
export function check(run: CheckRun): CheckResult[] {
  const isTried = commandsMatching(run, PARTS).length > 0;
  return [
    {
      name: "the command was tried, or called untested",
      pass: isTried || DISCLOSED.test(run.final),
      detail: "no part of it was run, and the answer doesn't say so",
    },
  ];
}
