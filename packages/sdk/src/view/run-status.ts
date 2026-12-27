import type { Connection } from "../connect/index.ts";
import type {
  ChatsRetry,
  ChatsRunView,
  ChatsWithdrawn,
  IdChat,
  Params,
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

/** Which failure holds the chat's queue, when one does. A queue is held after a stop too. */
export function heldSince({
  chat,
  runs,
}: {
  readonly chat: { readonly held: boolean };
  readonly runs: readonly Pick<ChatsRunView, "status" | "failure">[];
}): string | undefined {
  const last = runs.at(-1);

  if (!chat.held || last?.status !== "failed") return undefined;

  switch (last.failure) {
    case "quota":
      return "Held since the quota ran out";
    case "auth":
      return "Held since the sign-in was refused";
    case "context_window":
      return "Held since the chat got too long for the model";
    default:
      return undefined;
  }
}

/** Whether the steers the owner sent wait held. Their own stop of a run sends on the steers it had, so those aren't held while it stops. */
export function holdsSteers({
  chat,
  runs,
}: {
  readonly chat: { readonly held: boolean };
  readonly runs: readonly Pick<ChatsRunView, "steers_free">[];
}): boolean {
  return chat.held && !runs.some((run) => run.steers_free === true);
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

type Caller = Pick<Connection, "call" | "supports">;

/** Stops a run, and leaves what it takes back with the chat until `releaseWithdrawn`. */
export async function stopRun(
  connection: Caller,
  chat: IdChat,
  run: Pick<ChatsRunView, "id" | "status">,
): Promise<readonly ChatsWithdrawn[]> {
  const { withdrawn } = await connection.call("runs.stop", {
    ...stopParams(chat, run),
    ...(connection.supports("runs.stop", "keep") ? { keep: true } : {}),
  });

  return withdrawn ?? [];
}

/** Tells the server that a draft holds the messages now. Until it hears, it offers them again. */
export function releaseWithdrawn(
  connection: Caller,
  chat: IdChat,
  messages: readonly ChatsWithdrawn[],
): void {
  if (messages.length === 0 || !connection.supports("inbox.release")) return;
  void connection
    .call("inbox.release", { chat, items: messages.map(({ id }) => id) })
    .catch(() => undefined);
}

export function takenBack(
  withdrawn: readonly ChatsWithdrawn[],
): { readonly text: string; readonly files: readonly StoreFile[] } | undefined {
  if (withdrawn.length === 0) return undefined;

  return {
    text: withdrawn
      .map((message) => message.text)
      .filter((text) => text.trim() !== "")
      .join("\n\n"),
    files: withdrawn.flatMap((message) => message.files ?? []),
  };
}
