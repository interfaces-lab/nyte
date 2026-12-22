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

export function runSpan(run: Pick<ChatsRunView, "created_at" | "ended_at">): {
  readonly startedAt: number;
  readonly endedAt: number | undefined;
} {
  return {
    startedAt: parseTimestampMs(run.created_at),
    endedAt: run.ended_at === undefined ? undefined : parseTimestampMs(run.ended_at),
  };
}

export function secondsUntil(until: string, now: number): number {
  const at = Date.parse(until);

  return Number.isFinite(at) ? Math.max(0, Math.ceil((at - now) / 1000)) : 0;
}

export function retryLabel(retry: Pick<ChatsRetry, "attempt">, secondsLeft: number): string {
  return secondsLeft > 0
    ? `Retrying in ${String(secondsLeft)} s · attempt ${String(retry.attempt + 1)}`
    : "Retrying…";
}

export type StopControl = "stop" | "stopping" | "force";

export type StopAsked = Exclude<StopControl, "stopping">;

export function stopControl(
  run: Pick<ChatsRunView, "status">,
  asked: StopAsked | undefined,
): StopControl {
  if (asked === "force") return "stopping";

  if (run.status === "unresponsive") return "force";

  return run.status === "stopping" || asked === "stop" ? "stopping" : "stop";
}

export function stopParams(
  chat: IdChat,
  run: Pick<ChatsRunView, "id" | "status">,
): Params<"runs.stop"> {
  return run.status === "unresponsive" ? { chat, run: run.id, force: true } : { chat, run: run.id };
}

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
