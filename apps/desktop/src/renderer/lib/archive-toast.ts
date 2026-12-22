import type { IdChat } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";

const TOAST_ID = "chats-archived";

const SHOWN_MS = 6000;

let archived: readonly IdChat[] = [];

export function undoArchived(restore: (chatId: IdChat) => void): void {
  const chats = archived;

  archived = [];
  toast.close(TOAST_ID);
  for (const id of chats.toReversed()) restore(id);
}

export function announceArchived(chatId: IdChat, restore: (chatId: IdChat) => void): void {
  archived = [...archived.filter((id) => id !== chatId), chatId];
  const chats = archived;

  toast.add({
    id: TOAST_ID,
    type: "success",
    title: `${String(chats.length)} ${chats.length === 1 ? "chat" : "chats"} archived`,
    timeout: SHOWN_MS,
    actionProps: { children: "Undo", onClick: () => undoArchived(restore) },
    onClose: () => {
      if (archived === chats) archived = [];
    },
  });
}
