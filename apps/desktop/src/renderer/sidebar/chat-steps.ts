import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";

export function chatBeside(from: IdChat | undefined, step: 1 | -1): IdChat | undefined {
  const listed = [...document.querySelectorAll<HTMLElement>("[data-chat-id]")]
    .filter((row) => row.closest("[hidden], [data-folded]") === null)
    .map((row) => row.dataset.chatId);
  const at = listed.indexOf(from);
  const onward =
    step === 1 ? listed.slice(at + 1) : listed.slice(0, at === -1 ? undefined : at).toReversed();

  return onward.find((id) => id !== from);
}

export function nextNeedingYou(
  chats: readonly ChatsRow[],
  blocked: ReadonlySet<IdChat>,
  from: IdChat | undefined,
): IdChat | undefined {
  const asking = new Set(
    chats.flatMap((chat) => (blocked.has(chat.id) ? [chat.parent ?? chat.id] : [])),
  );
  const listed = chats.filter((chat) => chat.parent === undefined);
  const needing: readonly (IdChat | undefined)[] = [
    ...listed.filter((chat) => asking.has(chat.id)),
    ...listed.filter((chat) => !asking.has(chat.id) && chat.unread === true),
  ].map((chat) => chat.id);
  const next = needing.indexOf(from) + 1;

  return needing[next] ?? needing.find((id) => id !== from);
}
