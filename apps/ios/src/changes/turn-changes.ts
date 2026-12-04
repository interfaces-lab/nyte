import type { RunId, TurnInfo } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";

/** A run that changed files, and whether it ended so its patches can no longer change. */
export interface ChangingRun {
  readonly run: RunId;
  readonly ended: boolean;
}

export function touchesFiles(turn: TurnInfo): boolean {
  const calls = turn.summary.byClass;

  return (
    calls.edit.count > 0 ||
    [calls.shell, calls.delegate, calls.custom].some((entry) => entry.paths.length > 0)
  );
}

/** The runs in the chat that changed files, oldest first. */
export function changingRuns(view: HeadView): ChangingRun[] {
  return view.turns.flatMap((turn) =>
    turn.run !== null && touchesFiles(turn)
      ? [{ run: turn.run, ended: turn.endedAt !== null }]
      : [],
  );
}
