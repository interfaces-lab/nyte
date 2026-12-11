import type { ReactElement } from "react";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { MenuItem, MenuSeparator } from "@nyte-ai/ui/menu";
import { ChatCopyMenuItems } from "./chat-card.tsx";

export interface ChatMenuHandlers {
  readonly onPin?: () => void;
  readonly onRename: () => void;
  readonly onFork?: () => void;
  readonly onMarkRead: () => void;
  readonly onOpenBeside?: () => void;
  readonly onArchive: () => void;
  readonly onDelete: () => void;
}

export function ChatMenuItems({
  chat,
  title,
  pinned = false,
  unread,
  handlers,
}: {
  readonly chat: ChatsRow;
  readonly title: string;
  readonly pinned?: boolean;
  readonly unread: boolean;
  readonly handlers: ChatMenuHandlers;
}): ReactElement {
  const subagent = chat.parent !== undefined;

  return (
    <>
      {handlers.onPin !== undefined && (
        <MenuItem
          icon={pinned ? "unpin" : "pin"}
          disabled={subagent}
          title={subagent ? "Subagent chats can't be pinned" : undefined}
          onClick={handlers.onPin}
        >
          {pinned ? "Unpin Chat" : "Pin Chat"}
        </MenuItem>
      )}
      <MenuItem icon="pencil" onClick={handlers.onRename}>
        Rename Chat…
      </MenuItem>
      {handlers.onFork !== undefined && (
        <MenuItem icon="fork" onClick={handlers.onFork}>
          Fork Chat
        </MenuItem>
      )}
      {unread && (
        <MenuItem icon="eye" onClick={handlers.onMarkRead}>
          Mark as Read
        </MenuItem>
      )}
      {handlers.onOpenBeside !== undefined && (
        <MenuItem icon="split-right" onClick={handlers.onOpenBeside}>
          Open Chat to the Side
        </MenuItem>
      )}
      <MenuItem icon="copy" onClick={() => void navigator.clipboard.writeText(title)}>
        Copy Chat Title
      </MenuItem>
      <ChatCopyMenuItems folder={chat.folder} />
      <MenuItem
        icon={chat.archived === true ? "unarchive" : "archive"}
        disabled={subagent}
        title={subagent ? "Subagent chats can't be archived" : undefined}
        onClick={handlers.onArchive}
      >
        {chat.archived === true ? "Restore Chat" : "Archive Chat"}
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        icon="trash"
        variant="danger"
        disabled={subagent}
        title={subagent ? "Subagent chats can't be deleted" : undefined}
        onClick={handlers.onDelete}
      >
        Delete Chat…
      </MenuItem>
    </>
  );
}
