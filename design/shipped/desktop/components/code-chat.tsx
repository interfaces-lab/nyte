// Written by kit/boards.mjs from kit/scenes/code-chat.mjs.
import { CodeChatDock as CodeChatDockDrawn } from "../kit/out/scenes/code-chat-dock.js";
import { CodeChatDockNewChat as CodeChatDockNewChatDrawn } from "../kit/out/scenes/code-chat-dock-new-chat.js";
import { CodeChatDockOffline as CodeChatDockOfflineDrawn } from "../kit/out/scenes/code-chat-dock-offline.js";
import { CodeChatDockFileOutside as CodeChatDockFileOutsideDrawn } from "../kit/out/scenes/code-chat-dock-file-outside.js";
import { CodeChatSwitcher as CodeChatSwitcherDrawn } from "../kit/out/scenes/code-chat-switcher.js";
import { CodeChatSwitcherNoDrafts as CodeChatSwitcherNoDraftsDrawn } from "../kit/out/scenes/code-chat-switcher-no-drafts.js";
import { CodeChatSwitcherNoChats as CodeChatSwitcherNoChatsDrawn } from "../kit/out/scenes/code-chat-switcher-no-chats.js";
import { CodeChatList as CodeChatListDrawn } from "../kit/out/scenes/code-chat-list.js";
import { CodeChatListLoading as CodeChatListLoadingDrawn } from "../kit/out/scenes/code-chat-list-loading.js";
import { CodeChatListEmpty as CodeChatListEmptyDrawn } from "../kit/out/scenes/code-chat-list-empty.js";

export function CodeChatDock() {
  return <CodeChatDockDrawn />;
}

export function CodeChatDockNewChat() {
  return <CodeChatDockNewChatDrawn />;
}

export function CodeChatDockOffline() {
  return <CodeChatDockOfflineDrawn />;
}

export function CodeChatDockFileOutside() {
  return <CodeChatDockFileOutsideDrawn />;
}

export function CodeChatSwitcher() {
  return <CodeChatSwitcherDrawn />;
}

export function CodeChatSwitcherNoDrafts() {
  return <CodeChatSwitcherNoDraftsDrawn />;
}

export function CodeChatSwitcherNoChats() {
  return <CodeChatSwitcherNoChatsDrawn />;
}

export function CodeChatList() {
  return <CodeChatListDrawn />;
}

export function CodeChatListLoading() {
  return <CodeChatListLoadingDrawn />;
}

export function CodeChatListEmpty() {
  return <CodeChatListEmptyDrawn />;
}
