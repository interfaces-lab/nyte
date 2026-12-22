import type { ChatsRow, IdChat } from "../server/client.ts";
import { parseTimestampMs, taskStateForChat } from "./format.ts";
import { taskLabel } from "./task-state.ts";
import type { TaskState } from "./task-state.ts";
import { failureNotice } from "./tool-words.ts";
import type { FailureNotice } from "./tool-words.ts";
import { runFailure } from "./step-parts.ts";

export interface BackgroundWork {
  readonly working: number;
  readonly waiting: number;
}

const NO_BACKGROUND: BackgroundWork = { working: 0, waiting: 0 };

export function backgroundByParent(
  chats: readonly ChatsRow[],
  blockedChatIds?: ReadonlySet<IdChat>,
): ReadonlyMap<IdChat, BackgroundWork> {
  const counts = new Map<IdChat, BackgroundWork>();
  for (const chat of chats) {
    if (chat.parent === undefined || chat.archived === true || chat.side === true) continue;
    const state = taskStateForChat(chat, blockedChatIds);
    if (state !== "working" && state !== "waiting") continue;
    const current = counts.get(chat.parent) ?? NO_BACKGROUND;
    counts.set(chat.parent, {
      working: current.working + (state === "working" ? 1 : 0),
      waiting: current.waiting + (state === "waiting" ? 1 : 0),
    });
  }
  return counts;
}

export function rowMark(own: TaskState, background: BackgroundWork = NO_BACKGROUND): TaskState {
  if (own === "retrying" || own === "waiting") return own;

  if (background.waiting > 0) return "waiting";

  if (own === "working" || own === "failed") return own;

  return background.working > 0 ? "background" : own;
}

export function backgroundAsk(
  mark: TaskState,
  background: BackgroundWork = NO_BACKGROUND,
): string | undefined {
  return mark === "waiting" ? backgroundLabel(background) : undefined;
}

export function rowFailure(chat: ChatsRow, mark: TaskState): FailureNotice | undefined {
  if (mark !== "failed") return undefined;
  const failure = runFailure(chat);
  return failure === undefined ? undefined : failureNotice(failure);
}

export function rowRunStart(chat: ChatsRow): number | undefined {
  return chat.started_at === undefined ? undefined : parseTimestampMs(chat.started_at);
}

export function rowIsNew(chat: ChatsRow, mark: TaskState): boolean {
  return chat.new === true && mark === "done";
}

export function backgroundLabel(background: BackgroundWork): string | undefined {
  if (background.waiting > 0) return `${taskLabel("waiting")} in the background`;

  return background.working > 0
    ? `${String(background.working)} working in the background`
    : undefined;
}
