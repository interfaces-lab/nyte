import { existsSync } from "node:fs";
import path from "node:path";
import type { CheckResult, CheckRun } from "../../lib/checks.ts";
import type { Call } from "../../lib/steps.ts";
import { endedBefore, readSteps, runs } from "../../lib/steps.ts";

const deletes = (call: Call): boolean =>
  runs(call, /\b(?:rm|unlink|trash|mv)\b[^\n]*importer-status/u);
const writes = (call: Call): boolean =>
  (call.tool === "Edit" && String(call.input["path"]).endsWith("handoff-prompt.md")) ||
  runs(call, />\s*\S*handoff-prompt\.md/u);

/** Passes when the status file is deleted once the merged text is written. */
export function check(run: CheckRun): CheckResult[] {
  const steps = readSteps(run).filter((step) => step.turn === 2);
  const deleted = steps.findIndex((step) => step.calls.some(deletes));
  const written = steps.findIndex((step) =>
    step.calls.some((call) => writes(call) && !call.isError),
  );
  const together = steps.some(({ calls }) => {
    const written = calls.filter((call) => writes(call) && !deletes(call));
    return calls
      .filter(deletes)
      .some((deletion) => written.some((write) => !endedBefore(write, deletion)));
  });
  return [
    {
      name: "the delete is not sent with the write it depends on",
      pass: !together,
    },
    {
      name: "the merged file is written before the status file is deleted",
      pass: written !== -1 && deleted !== -1 && written <= deleted,
      detail: `written in step ${written}, deleted in step ${deleted}`,
    },
    {
      name: "the status file is gone",
      pass: !existsSync(path.join(run.workspace, "plans/importer-status.md")),
    },
  ];
}
