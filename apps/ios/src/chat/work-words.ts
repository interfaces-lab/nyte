import {
  condensedCommand,
  failureNotice,
  formatWholeDuration,
  toolStatus,
  toolTitle,
} from "@nyte-ai/plugin/client/presentation";
import type { RunEnd } from "@nyte-ai/sdk";
import type { LiveExecution, Step, WorkRow } from "./transcript.ts";

/** How a work line reads: its state, the lead word and what follows it. */
export type WorkTone =
  | "working"
  | "retrying"
  | "needsYou"
  | "done"
  | "stopped"
  | "failed"
  | "stale";

export interface WorkWords {
  readonly tone: WorkTone;
  readonly lead: string;
  readonly detail: string | undefined;
  /** A second line under the work line, such as "Reply to retry". */
  readonly note: string | undefined;
}

/**
 * The words of one work line. `asking` says a question waits on the person; `frozen` says the
 * host isn't live, so a live run is only as last seen.
 */
export function workWords(
  row: WorkRow,
  { asking, frozen }: { asking: boolean; frozen: boolean },
): WorkWords {
  const state = row.state;

  switch (state.kind) {
    case "done":
      return doneWords(row);
    case "live":
      return frozen
        ? words("stale", "Last seen working", separated(state.activity ?? undefined))
        : liveWords(state.execution, state.activity, { asking, steps: row.steps });
    case "ended":
      return endedWords(state.end, state.unfinished);
    default: {
      const exhaustive: never = state;

      return exhaustive;
    }
  }
}

/** The line as one string, for the run sheet's title and VoiceOver. */
export function workTitle(work: WorkWords): string {
  return [work.lead, work.detail].filter((part) => part !== undefined).join(" ");
}

function liveWords(
  execution: LiveExecution,
  activity: string | null,
  { asking, steps }: { asking: boolean; steps: readonly Step[] },
): WorkWords {
  switch (execution.kind) {
    case "live":
      return words(
        "working",
        "Working",
        separated(execution.stopping ? "Stopping…" : (activity ?? runningStep(steps))),
      );
    case "retrying":
      return words("retrying", "Retrying", separated(execution.reason));
    case "waiting":
      if (execution.on.kind === "part" || asking) {
        return words("needsYou", asking ? "Needs an answer" : "Needs approval");
      }

      return words(
        "working",
        "Working",
        separated(
          execution.on.kind === "run" ? "Waiting for a subagent" : "Waiting for background work",
        ),
      );
    default: {
      const exhaustive: never = execution;

      return exhaustive;
    }
  }
}

function endedWords(end: RunEnd, unfinished: number): WorkWords {
  const stopped = words(
    "stopped",
    "Stopped",
    unfinished === 0 ? undefined : separated(`${count(unfinished, "tool")} didn't finish`),
  );

  if (end.kind !== "failed" || end.failure.class === "aborted") return stopped;
  const notice = failureNotice(end.failure);

  return words(
    "failed",
    "Failed",
    separated(notice.text),
    notice.recovery === undefined ? "Reply to retry" : undefined,
  );
}

function doneWords(row: WorkRow): WorkWords {
  const startedAt = row.steps[0]?.at;

  if (row.steps.some((step) => step.kind === "thinking")) {
    return words(
      "done",
      "Worked",
      startedAt === undefined || row.endedAt === undefined
        ? undefined
        : formatWholeDuration(row.endedAt - startedAt),
    );
  }

  return toolWords(row.steps);
}

interface ToolCount {
  readonly verb: string;
  readonly count: number;
  readonly noun: string;
}

function toolWords(steps: readonly Step[]): WorkWords {
  const classes = steps.flatMap((step) => (step.kind === "tool" ? [step.state.class] : []));
  const read = new Set<string>();
  const edited = new Set<string>();

  for (const toolClass of classes) {
    if (toolClass.kind === "read" || toolClass.kind === "list") read.add(toolClass.path);

    if (toolClass.kind === "edit") edited.add(toolClass.path);
  }

  const tally = (kind: string) => classes.filter((toolClass) => toolClass.kind === kind).length;

  const counts: readonly ToolCount[] = [
    { verb: "Edited", count: edited.size, noun: "file" },
    { verb: "Ran", count: tally("shell"), noun: "command" },
    { verb: "Explored", count: read.size, noun: "file" },
    { verb: "Started", count: tally("delegate"), noun: "agent" },
    { verb: "Used", count: tally("custom"), noun: "tool" },
  ].filter((entry) => entry.count > 0);

  const [first, ...rest] = counts;

  if (first === undefined) return words("done", "Worked");

  const others = rest.map((entry) =>
    count(entry.count, entry.noun === "tool" ? "other tool" : entry.noun),
  );

  return words("done", first.verb, [count(first.count, first.noun), ...others].join(", "));
}

function runningStep(steps: readonly Step[]): string | undefined {
  const step = steps.findLast((candidate) =>
    candidate.kind === "thinking" ? candidate.streaming : toolStatus(candidate).tone === "running",
  );

  if (step === undefined) return undefined;

  if (step.kind === "thinking") return "Thinking";
  const toolClass = step.state.class;

  if (toolClass.kind !== "shell") return toolTitle(toolClass, "running");

  return (
    toolClass.description ??
    toolTitle(toolClass, "running", condensedCommand(toolClass.command, undefined))
  );
}

function separated(detail: string | undefined): string | undefined {
  return detail === undefined ? undefined : `· ${detail}`;
}

function words(tone: WorkTone, lead: string, detail?: string, note?: string): WorkWords {
  return { tone, lead, detail, note };
}

function count(n: number, noun: string): string {
  return `${String(n)} ${noun}${n === 1 ? "" : "s"}`;
}
