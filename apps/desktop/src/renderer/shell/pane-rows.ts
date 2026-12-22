import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { listPanes } from "../layout/tree.ts";
import { useSameItems } from "../lib/use-same-items.ts";
import type { ChatLayout } from "./chat-layout.ts";

export function usePaneRows(
  chats: readonly ChatsRow[],
  layout: ChatLayout | undefined,
): readonly ChatsRow[] {
  const shown = new Set<IdChat>(
    layout === undefined
      ? []
      : listPanes(layout.root).flatMap(({ content }) =>
          content.kind === "chat" ? [content.chat] : [],
        ),
  );

  for (let size = -1; size !== shown.size;) {
    size = shown.size;
    for (const row of chats) {
      if (row.parent !== undefined && shown.has(row.parent)) shown.add(row.id);
    }
  }

  return useSameItems(chats.filter((row) => shown.has(row.id)));
}
