// Written by kit/boards.mjs from kit/scenes/shell.mjs.
import { ChatWindow as ChatWindowDrawn } from "../kit/out/scenes/chat-window.js";
import { ChatRowMenu as ChatRowMenuDrawn } from "../kit/out/scenes/chat-row-menu.js";
import { DeleteChatDialog as DeleteChatDialogDrawn } from "../kit/out/scenes/delete-chat-dialog.js";

export function ChatWindow() {
  return <ChatWindowDrawn />;
}

export function ChatRowMenu() {
  return <ChatRowMenuDrawn />;
}

export function DeleteChatDialog() {
  return <DeleteChatDialogDrawn />;
}
