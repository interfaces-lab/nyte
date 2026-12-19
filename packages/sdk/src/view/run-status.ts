import type {
  ChatsRetry,
  ChatsRunView,
  IdChat,
  Params,
  Result,
  StoreFile,
} from "../server/client.ts";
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

/**
 * What Stop does for a going run now: ask it to stop, wait while it stops, or force it. A run still
 * stopping after 10 seconds reads unresponsive, and the next Stop forces it.
 */
export type StopControl = "stop" | "stopping" | "force";

/** The Stop the owner pressed for a run on this device, while its call is out. */
export type StopAsked = Exclude<StopControl, "stopping">;

/**
 * Stop's state for `run`, given the Stop this device asked for it, if any. A forced stop waits for
 * the server to answer; an asked one waits until the run reads unresponsive.
 */
export function stopControl(
  run: Pick<ChatsRunView, "status">,
  asked: StopAsked | undefined,
): StopControl {
  if (asked === "force") return "stopping";

  if (run.status === "unresponsive") return "force";

  return run.status === "stopping" || asked === "stop" ? "stopping" : "stop";
}

/** The `runs.stop` call Stop makes for `run`: forced once the run reads unresponsive. */
export function stopParams(
  chat: IdChat,
  run: Pick<ChatsRunView, "id" | "status">,
): Params<"runs.stop"> {
  return run.status === "unresponsive" ? { chat, run: run.id, force: true } : { chat, run: run.id };
}

/**
 * The messages a stopped run took back, joined into one draft for the composer. Their texts come
 * oldest first, blank ones left out, separated by a blank line, with all of their files.
 * Undefined when the stop took nothing back, as it does once the run has answered.
 */
export function takenBack(
  stopped: Result<"runs.stop">,
): { readonly text: string; readonly files: readonly StoreFile[] } | undefined {
  const withdrawn = stopped.withdrawn ?? [];

  if (withdrawn.length === 0) return undefined;

  return {
    text: withdrawn
      .map((message) => message.text)
      .filter((text) => text.trim() !== "")
      .join("\n\n"),
    files: withdrawn.flatMap((message) => message.files ?? []),
  };
}
