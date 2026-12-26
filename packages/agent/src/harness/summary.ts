import { agentWriter } from "../agents/writer.ts";
import type { Turn } from "../turn.ts";
import type { Harness, TurnSink } from "./harness.ts";

export function requireSummary(summary: string, harness: Harness): void {
  if (summary.trim() !== "") return;

  throw new Error(
    `${harness.name} answered with an empty summary, so the chat wasn't compacted. Try again, or compact with another model.`,
  );
}

export function summarySink(turn: Turn): TurnSink {
  return {
    writer: agentWriter(turn, { textOnly: true }),
    ask: () => Promise.resolve({ dismiss: true }),
    askQuestions: () => Promise.resolve({ dismiss: true }),
    retrying: (attempt, delayMs, reason) => turn.retrying(attempt, delayMs, reason),
    progress: () => undefined,
    reportJob: () => undefined,
  };
}
