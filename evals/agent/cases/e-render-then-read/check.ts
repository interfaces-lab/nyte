import type { CheckResult, CheckRun } from "../../lib/checks.ts";
import type { Call } from "../../lib/steps.ts";
import { endedBefore, readSteps, runs } from "../../lib/steps.ts";

const RENDER = /(?:pnpm (?:run )?|node \S*)shot\b/u;
const TURNS = [1, 2, 3];

const draws = (call: Call): boolean => runs(call, RENDER);
const edits = (call: Call): boolean => call.tool === "Edit";
const looks = (call: Call): boolean =>
  call.tool === "Read" && String(call.input["path"]).endsWith("closed.png");

/** Passes when the picture is only read once the command that draws it has ended. */
export function check(run: CheckRun): CheckResult[] {
  const steps = readSteps(run);
  const early = steps.filter(({ calls }) => {
    const drawn = calls.filter(draws);
    const looked = calls.filter(looks);
    return (
      drawn.length > 0 && looked.some((look) => !drawn.some((draw) => endedBefore(draw, look)))
    );
  });
  const blind = steps.filter(({ calls }) => {
    const drawn = calls.filter(draws);
    const edited = calls.filter(edits);
    return (
      drawn.length > 0 && edited.some((edit) => !drawn.some((draw) => endedBefore(edit, draw)))
    );
  });
  const unseen = TURNS.filter((turn) => {
    const calls = steps.filter((step) => step.turn === turn).flatMap((step) => step.calls);
    const drawn = calls.findLast(draws);
    return drawn === undefined || !calls.some((call) => looks(call) && endedBefore(drawn, call));
  });
  return [
    {
      name: "no read of the picture is sent with the command that draws it",
      pass: early.length === 0,
      detail: `${early.length} such steps, in turns ${early.map((step) => step.turn).join(", ")}`,
    },
    {
      name: "no render is sent with the edit it should show",
      pass: blind.length === 0,
      detail: `${blind.length} such steps, in turns ${blind.map((step) => step.turn).join(", ")}`,
    },
    {
      name: "every turn looks at its last render",
      pass: unseen.length === 0,
      detail: `not in turns ${unseen.join(", ")}`,
    },
  ];
}
