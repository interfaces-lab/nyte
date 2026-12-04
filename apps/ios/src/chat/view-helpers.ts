import { HeadNameSchema, PartIdSchema, SessionIdSchema } from "@nyte-ai/schema";
import type { HeadName, PartId, RunView, SessionId, SessionInfo } from "@nyte-ai/sdk";
import { mainHead } from "@nyte-ai/plugin/client/presentation";

export function liveRun(session: SessionInfo): RunView | undefined {
  const execution = mainHead(session)?.execution;

  return execution === undefined || execution.kind === "idle" ? undefined : execution.run;
}

export function hasRun(session: SessionInfo): boolean {
  const execution = mainHead(session)?.execution;

  return execution !== undefined && (execution.kind !== "idle" || execution.lastRun !== null);
}

export function parseSessionId(raw: string | undefined): SessionId | undefined {
  const result = SessionIdSchema["~standard"].validate(raw);

  return result instanceof Promise || result.issues !== undefined ? undefined : result.value;
}

export function parseHeadName(raw: string | undefined): HeadName | undefined {
  const result = HeadNameSchema["~standard"].validate(raw);

  return result instanceof Promise || result.issues !== undefined ? undefined : result.value;
}

export function parsePartId(raw: string | undefined): PartId | undefined {
  const result = PartIdSchema["~standard"].validate(raw);

  return result instanceof Promise || result.issues !== undefined ? undefined : result.value;
}
