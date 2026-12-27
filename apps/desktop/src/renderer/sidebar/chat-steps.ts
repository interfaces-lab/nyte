import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { backgroundByParent, chatStatus, rowMark, taskStateForChat } from "@nyte-ai/sdk/view";
import type { Settling } from "@nyte-ai/sdk/view";

const NEVER_SETTLE: Settling = { now: 0, after: Infinity };

/** Returns the next or previous visible chat id relative to `from` in the sidebar list. */
export function chatBeside(from: IdChat | undefined, step: 1 | -1): IdChat | undefined {
  const listed = [...document.querySelectorAll<HTMLElement>("[data-chat-id]")]
    .filter((row) => row.closest("[hidden], [data-folded]") === null)
    .map((row) => row.dataset.chatId);
  const at = listed.indexOf(from);
  const onward =
    step === 1 ? listed.slice(at + 1) : listed.slice(0, at === -1 ? undefined : at).toReversed();

  return onward.find((id) => id !== from);
}

/** Returns active root chat ids that need attention: waiting on input first, then unread replies. */
export function needingYou(
  chats: readonly ChatsRow[],
  blocked?: ReadonlySet<IdChat>,
  jobs?: ReadonlySet<IdChat>,
): readonly IdChat[] {
  const background = backgroundByParent(chats, blocked);
  const waiting: IdChat[] = [];
  const unread: IdChat[] = [];

  for (const chat of chats) {
    if (chat.parent !== undefined || chat.archived === true) continue;
    const state = rowMark(taskStateForChat(chat, blocked, jobs), background.get(chat.id));
    if (chatStatus(chat, () => state, NEVER_SETTLE) !== "needs-you") continue;
    (state === "waiting" ? waiting : unread).push(chat.id);
  }

  return [...waiting, ...unread];
}

/** Steps to the next active root chat that needs attention, wrapping after the last one. */
export function nextNeedingYou(
  chats: readonly ChatsRow[],
  blocked: ReadonlySet<IdChat>,
  from: IdChat | undefined,
  jobs?: ReadonlySet<IdChat>,
): IdChat | undefined {
  const needing: readonly (IdChat | undefined)[] = needingYou(chats, blocked, jobs);
  const next = needing.indexOf(from) + 1;

  return needing[next] ?? needing.find((id) => id !== from);
}
