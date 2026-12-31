import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import type { ChatStatus, TaskState } from "@nyte-ai/sdk/view";
import { Kbd } from "@nyte-ai/ui/kbd";
import { MenuItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger } from "@nyte-ai/ui/menu";
import type { ReactElement } from "react";
import { MoveChatItems } from "../hosts/move-chat.tsx";

export interface ChatMenu {
  readonly id: IdChat;
  readonly pinned: boolean;
  readonly pinnable: boolean;
  readonly forkable: boolean;
  readonly archived: boolean;
  readonly folder: string | undefined;
}

const RUNNING: ReadonlySet<TaskState> = new Set(["working", "retrying", "waiting"]);

export function chatMenu(row: ChatsRow, state: TaskState): ChatMenu {
  return {
    id: row.id,
    pinned: row.pinned === true,
    pinnable: row.parent === undefined,
    forkable: !RUNNING.has(state),
    archived: row.archived === true,
    folder: row.folder,
  };
}

export function settles(mark: TaskState, status: ChatStatus): boolean {
  return mark !== "waiting" && (status === "stopped" || status === "needs-you");
}

function copy(text: string): void {
  void navigator.clipboard.writeText(text);
}

export interface ChatMenuActions {
  readonly onPin?: (pinned: boolean) => void;
  readonly onRename: () => void;
  readonly onFork: (() => void) | undefined;
  readonly onSettle: (() => void) | undefined;
  readonly onArchive?: () => void;
  readonly onDelete: () => void;
}

/** A chat's actions as menu items. Pin and Archive appear only when given: a sidebar row has them as buttons instead. */
export function ChatMenuItems({
  title,
  chat,
  archiveShortcut,
  onPin,
  onRename,
  onFork,
  onSettle,
  onArchive,
  onDelete,
}: ChatMenuActions & {
  readonly title: string;
  readonly chat: ChatMenu;
  readonly archiveShortcut?: string[] | undefined;
}): ReactElement {
  return (
    <>
      {onPin !== undefined && (
        <MenuItem
          icon={chat.pinned ? "unpin" : "pin"}
          disabled={!chat.pinnable}
          title={chat.pinnable ? undefined : "Subagent chats can't be pinned"}
          onClick={() => onPin(!chat.pinned)}
        >
          {chat.pinned ? "Unpin Chat" : "Pin Chat"}
        </MenuItem>
      )}
      <MenuItem icon="pencil" onClick={onRename}>
        Rename Chat…
      </MenuItem>
      {onFork !== undefined && (
        <MenuItem
          icon="fork"
          disabled={!chat.forkable}
          title={chat.forkable ? undefined : "Available when the agent is done"}
          onClick={onFork}
        >
          Fork Chat
        </MenuItem>
      )}
      {chat.pinnable && <MoveChatItems chat={chat.id} folder={chat.folder} idle={chat.forkable} />}
      <MenuSub>
        <MenuSubTrigger icon="copy">Copy</MenuSubTrigger>
        <MenuSubContent>
          <MenuItem layout="plain" onClick={() => copy(title)}>
            Title
          </MenuItem>
          {chat.folder !== undefined && (
            <MenuItem layout="plain" onClick={() => copy(chat.folder ?? "")}>
              Folder Path
            </MenuItem>
          )}
          <MenuItem layout="plain" onClick={() => copy(chat.id)}>
            Chat ID
          </MenuItem>
        </MenuSubContent>
      </MenuSub>
      {(onSettle !== undefined || onArchive !== undefined) && <MenuSeparator />}
      {onSettle !== undefined && (
        <MenuItem icon="checkmark" onClick={onSettle}>
          Settle Chat
        </MenuItem>
      )}
      {onArchive !== undefined && (
        <MenuItem
          icon={chat.archived ? "unarchive" : "archive"}
          meta={archiveShortcut && <Kbd keys={archiveShortcut} variant="plain" />}
          onClick={onArchive}
        >
          {chat.archived ? "Restore Chat" : "Archive Chat"}
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem icon="trash" variant="danger" onClick={onDelete}>
        Delete Chat…
      </MenuItem>
    </>
  );
}
