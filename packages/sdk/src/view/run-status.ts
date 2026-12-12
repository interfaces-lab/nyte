import type { ChatsRetry, ChatsRunView } from "../server/client.ts";
import { parseTimestampMs } from "./format.ts";
import type { TaskState } from "./task-state.ts";

/**
 * Where a run stands as a task: waiting on the owner, waiting out a provider error, working,
 * failed or done. A run waiting on a subagent is still working; the subagent's own row says why.
 */
export function runTaskState(
  run: Pick<ChatsRunView, "status" | "waiting" | "retry"> | undefined,
): TaskState {
  switch (run?.status) {
    case "queued":
    case "running":
    case "stopping":
    case "unresponsive":
      if (run.waiting?.on === "owner") return "waiting";

      return run.retry === undefined ? "working" : "retrying";
    case "failed":
      return "failed";
    case "stopped":
    case "completed":
    case undefined:
      return "done";
  }
}

/** When a run started and, once it has, when it ended, in milliseconds since the epoch. */
export function runSpan(run: Pick<ChatsRunView, "created_at" | "ended_at">): {
  readonly startedAt: number;
  readonly endedAt: number | undefined;
} {
  return {
    startedAt: parseTimestampMs(run.created_at),
    endedAt: run.ended_at === undefined ? undefined : parseTimestampMs(run.ended_at),
  };
}

/** Whole seconds from `now` until the ISO time `until`, never below zero. */
export function secondsUntil(until: string, now: number): number {
  const at = Date.parse(until);

  return Number.isFinite(at) ? Math.max(0, Math.ceil((at - now) / 1000)) : 0;
}

/**
 * What a run waiting out a provider error says: the seconds left and the attempt that comes
 * next, "Retrying in 12 s · attempt 3", then "Retrying…" once the server's time has come.
 */
export function retryLabel(retry: Pick<ChatsRetry, "attempt">, secondsLeft: number): string {
  return secondsLeft > 0
    ? `Retrying in ${String(secondsLeft)} s · attempt ${String(retry.attempt + 1)}`
    : "Retrying…";
}
