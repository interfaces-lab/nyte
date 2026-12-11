import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import type { IconName } from "@nyte-ai/ui/icon";
import { chatCardEntryFromRow } from "../components/chat-card.tsx";
import type { ChatCardEntry } from "../components/chat-card.tsx";
import { taskLabel } from "../components/task-mark.tsx";
import type { TaskState } from "../components/task-mark.tsx";
import { chatDisplayTitle, taskStateForChat } from "../feeds/types.ts";
import type { WindowTab, WindowTabsState } from "./tab-model.ts";

export const NEW_CHAT_TITLE = "New Chat";

export interface WindowTabMark {
  readonly state: TaskState;
  readonly unread: boolean;
}

export interface WindowTabItem {
  readonly id: string;
  readonly title: string;
  readonly tooltip: string;
  readonly chatId: IdChat | undefined;
  readonly chatRow: ChatsRow | undefined;
  readonly cardEntries: readonly ChatCardEntry[];
  readonly parent?: IdChat;
  readonly glyph: IconName | undefined;
  readonly preview: boolean;
  readonly mark: WindowTabMark | undefined;
}

export function windowTabItems(
  state: WindowTabsState,
  chats: readonly ChatsRow[],
  blockedChatIds?: ReadonlySet<IdChat>,
  previous: readonly WindowTabItem[] = [],
): readonly WindowTabItem[] {
  const byId = new Map<IdChat, ChatsRow>();

  for (const row of chats) byId.set(row.id, row);

  const items = state.tabs.map((tab) => {
    const item = tabItem(tab, byId, blockedChatIds);
    const kept = previous.find((entry) => entry.id === item.id);

    return kept !== undefined &&
      kept.title === item.title &&
      kept.tooltip === item.tooltip &&
      kept.chatId === item.chatId &&
      kept.chatRow === item.chatRow &&
      kept.parent === item.parent &&
      kept.glyph === item.glyph &&
      kept.preview === item.preview &&
      kept.mark?.state === item.mark?.state &&
      kept.mark?.unread === item.mark?.unread
      ? kept
      : item;
  });

  return items.length === previous.length && items.every((item, index) => item === previous[index])
    ? previous
    : items;
}

function tabItem(
  tab: WindowTab,
  chats: ReadonlyMap<IdChat, ChatsRow>,
  blockedChatIds?: ReadonlySet<IdChat>,
): WindowTabItem {
  if (tab.place.kind === "blank") {
    return {
      id: tab.id,
      title: NEW_CHAT_TITLE,
      tooltip: NEW_CHAT_TITLE,
      chatId: undefined,
      chatRow: undefined,
      cardEntries: [],
      glyph: "new-chat",
      preview: tab.preview,
      mark: undefined,
    };
  }

  const row = chats.get(tab.place.chatId);
  const title = row === undefined ? NEW_CHAT_TITLE : chatDisplayTitle(row);
  const mark: WindowTabMark | undefined =
    row === undefined
      ? undefined
      : { state: taskStateForChat(row, blockedChatIds), unread: row.unread === true };

  return {
    id: tab.id,
    title,
    tooltip: title,
    chatId: tab.place.chatId,
    chatRow: row,
    cardEntries: row === undefined ? [] : [chatCardEntryFromRow(row)],
    ...(row?.parent !== undefined ? { parent: row.parent } : {}),
    glyph: "new-chat",
    preview: tab.preview,
    mark,
  };
}

export function tabName(
  tab: Pick<WindowTabItem, "tooltip" | "preview">,
  mark: WindowTabMark | undefined,
): string {
  return [
    tab.tooltip,
    ...(mark === undefined || mark.state === "done" ? [] : [taskLabel(mark.state).toLowerCase()]),
    ...(mark?.unread === true ? ["unread"] : []),
    ...(tab.preview ? ["preview"] : []),
  ].join(", ");
}
