import { failureNotice } from "@nyte-ai/plugin/client/presentation";
import type { RunEnd, SessionId } from "@nyte-ai/sdk";
import type { LiveExecution, WorkRow } from "./transcript.ts";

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
  readonly note: string | undefined;
}

interface WorkContext {
  readonly asking: boolean;
  readonly frozen: boolean;
  readonly agentTitle?: (session: SessionId) => string | undefined;
}

/** A quiet summary of a run. Commands, arguments and results stay in the activity sheet. */
export function workWords(row: WorkRow, { asking, frozen, agentTitle }: WorkContext): WorkWords {
  const state = row.state;

  switch (state.kind) {
    case "done":
      return words("done", "Finished without a reply");
    case "live": {
      if (frozen) return words("stale", "Last seen working");
      const execution = state.execution;
      if (execution.kind === "waiting") {
        return waitingWords(execution, asking, agentTitle);
      }
      if (execution.kind === "retrying") return words("retrying", "Retrying", execution.reason);
      if (execution.stopping) return words("working", "Stopping…");

      const last = row.steps.at(-1);
      const fallback = last?.kind === "thinking" && last.streaming ? "Thinking" : "Working";
      return words("working", state.activity?.trim() || fallback);
    }
    case "ended":
      return endedWords(state.end, state.unfinished);
    default: {
      const exhaustive: never = state;
      return exhaustive;
    }
  }
}

function waitingWords(
  execution: Extract<LiveExecution, { kind: "waiting" }>,
  asking: boolean,
  agentTitle: WorkContext["agentTitle"],
): WorkWords {
  if (asking) return words("needsYou", "Waiting for your answer");
  if (execution.on.kind === "part") return words("needsYou", "Needs approval");
  if (execution.on.kind === "run") {
    const name = agentTitle?.(execution.on.session);
    return words("working", name === undefined ? "Waiting for a subagent" : `Waiting on ${name}`);
  }
  return words("working", "Waiting for background work");
}

function endedWords(end: RunEnd, unfinished: number): WorkWords {
  if (end.kind === "failed" && end.failure.class !== "aborted") {
    const notice = failureNotice(end.failure);
    return words(
      "failed",
      "Failed",
      notice.text,
      notice.recovery === undefined ? "Reply to retry" : undefined,
    );
  }
  const detail =
    unfinished === 0
      ? undefined
      : `${String(unfinished)} ${unfinished === 1 ? "tool" : "tools"} didn't finish`;
  return words("stopped", "Stopped", detail);
}

function words(tone: WorkTone, lead: string, detail?: string, note?: string): WorkWords {
  return { tone, lead, detail: detail === undefined ? undefined : `· ${detail}`, note };
}
