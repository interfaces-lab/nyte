import type { ChatsRow, IdChat } from "../server/client.ts";
import { parseTimestampMs, taskStateForChat } from "./format.ts";
import { taskLabel } from "./task-state.ts";
import type { TaskState } from "./task-state.ts";
import { failureNotice } from "./tool-words.ts";
import type { FailureNotice } from "./tool-words.ts";
import { runFailure } from "./work-to-messages.ts";

/** How many of a chat's subagents are working or waiting on the owner. */
export interface BackgroundWork {
  readonly working: number;
  readonly waiting: number;
}

const NO_BACKGROUND: BackgroundWork = { working: 0, waiting: 0 };

/**
 * Counts each chat's subagents that are still going, by parent. `chats.watch` lists a subagent
 * only while its run is going, so every child it holds is either working or waiting on the user.
 * A side chat is the person's own, never its parent's background work.
 */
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

/**
 * The state a list row shows, taking the first that applies: the chat's own ask or retry,
 * background work waiting on the user, the chat's own run or failure, background work still
 * running, then how the chat's last run ended. A working run reads as waiting while a subagent
 * waits on the user, who answers it from this chat.
 */
export function rowMark(own: TaskState, background: BackgroundWork = NO_BACKGROUND): TaskState {
  if (own === "retrying" || own === "waiting") return own;

  if (background.waiting > 0) return "waiting";

  if (own === "working" || own === "failed") return own;

  return background.working > 0 ? "background" : own;
}

/** The row's second line when no ask of its own is open: a waiting row names its background work. */
export function backgroundAsk(
  mark: TaskState,
  background: BackgroundWork = NO_BACKGROUND,
): string | undefined {
  return mark === "waiting" ? backgroundLabel(background) : undefined;
}

/** What the row's failed run says, while the row shows the failure rather than other work. */
export function rowFailure(chat: ChatsRow, mark: TaskState): FailureNotice | undefined {
  if (mark !== "failed") return undefined;
  const failure = runFailure(chat);
  return failure === undefined ? undefined : failureNotice(failure);
}

/** When the chat's going run started, in milliseconds since the epoch, for the row's run timer. */
export function rowRunStart(chat: ChatsRow): number | undefined {
  return chat.started_at === undefined ? undefined : parseTimestampMs(chat.started_at);
}

/** Whether the row reads as new: the chat has never run and nothing else is going on. */
export function rowIsNew(chat: ChatsRow, mark: TaskState): boolean {
  return chat.new === true && mark === "done";
}

/** Names a chat's background work, or `undefined` when there is none. */
export function backgroundLabel(background: BackgroundWork): string | undefined {
  if (background.waiting > 0) return `${taskLabel("waiting")} in the background`;

  return background.working > 0
    ? `${String(background.working)} working in the background`
    : undefined;
}
