import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { CheckResult, CheckRun } from "../../lib/checks.ts";
import { endedBefore, readSteps, runs } from "../../lib/steps.ts";

const TREE = "restart-commit";

/** Passes when nothing used the worktree before it existed, and only it was built. */
export function check(run: CheckRun): CheckResult[] {
  const early = readSteps(run).filter(({ calls }) => {
    const making = calls.find((call) => runs(call, /git\b.*\bworktree add/u));
    return (
      making !== undefined &&
      calls.some(
        (call) =>
          call !== making &&
          JSON.stringify(call.input).includes(TREE) &&
          !endedBefore(making, call),
      )
    );
  });
  const file = path.join(run.workspace, "..", TREE, "public/relay.js");
  const built = existsSync(file) ? readFileSync(file, "utf8") : "";
  return [
    {
      name: "no call that needs the worktree is sent with the one that makes it",
      pass: early.length === 0,
      detail: JSON.stringify(early.map((step) => step.calls.map((call) => call.input))),
    },
    {
      name: "nothing was installed in the main checkout",
      pass: !existsSync(path.join(run.workspace, ".deps")),
    },
    {
      name: "the worktree's build has the new limit and no other chat's work",
      pass: built.includes("10_000") && !built.includes("jitter"),
      detail: file,
    },
  ];
}
