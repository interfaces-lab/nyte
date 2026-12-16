import type { IdChat } from "@nyte-ai/sdk/server";
import {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@nyte-ai/ui/context-menu";
import { Input } from "@nyte-ai/ui/input";
import { useRef, useState } from "react";
import type { ComponentProps, ReactElement } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { normalizeChatTitle } from "../sidebar/sidebar.tsx";
import type { PaneMenu } from "./chat-layout.ts";

/** What the menu on a chat pane's title does with the pane's chat. */
export interface PaneChatActions {
  readonly onPinChat: (chatId: IdChat, pinned: boolean) => void;
  readonly onRenameChat: (chatId: IdChat, title: string) => void;
  readonly onForkChat: (chatId: IdChat) => void;
}

function copy(text: string): void {
  void getShellBridge().writeClipboardText(text);
}

/** The items of the menu on a chat pane's title: Pin, Rename, Fork and Copy. */
export function PaneMenuItems({
  title,
  chat,
  onPinChat,
  onRename,
  onForkChat,
}: {
  /** The chat's title, which Copy offers. */
  readonly title: string;
  readonly chat: PaneMenu;
  readonly onPinChat: (chatId: IdChat, pinned: boolean) => void;
  readonly onRename: () => void;
  readonly onForkChat: (chatId: IdChat) => void;
}): ReactElement {
  return (
    <>
      <ContextMenuItem
        icon={chat.pinned ? "unpin" : "pin"}
        disabled={!chat.pinnable}
        title={chat.pinnable ? undefined : "Subagent chats can't be pinned"}
        onClick={() => onPinChat(chat.id, !chat.pinned)}
      >
        {chat.pinned ? "Unpin Chat" : "Pin Chat"}
      </ContextMenuItem>
      <ContextMenuItem icon="pencil" onClick={onRename}>
        Rename Chat…
      </ContextMenuItem>
      {chat.forkable && (
        <ContextMenuItem icon="fork" onClick={() => onForkChat(chat.id)}>
          Fork Chat
        </ContextMenuItem>
      )}
      <ContextMenuSub>
        <ContextMenuSubTrigger icon="copy">Copy</ContextMenuSubTrigger>
        <ContextMenuSubContent>
          <ContextMenuItem layout="plain" onClick={() => copy(title)}>
            Title
          </ContextMenuItem>
          {chat.folder !== undefined && (
            <ContextMenuItem layout="plain" onClick={() => copy(chat.folder ?? "")}>
              Folder Path
            </ContextMenuItem>
          )}
          <ContextMenuItem layout="plain" onClick={() => copy(chat.id)}>
            Chat ID
          </ContextMenuItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
    </>
  );
}

/**
 * The field a chat's title turns into while it is renamed: Enter or leaving it keeps the new
 * title, Escape the old one.
 */
export function RenameTitle({
  title,
  xstyle,
  onRename,
  onDone,
}: {
  readonly title: string;
  readonly xstyle?: ComponentProps<typeof Input>["xstyle"];
  readonly onRename: (title: string) => void;
  readonly onDone: () => void;
}): ReactElement {
  const [draft, setDraft] = useState(title);
  const settled = useRef(false);

  const settle = (keep: boolean): void => {
    if (settled.current) return;
    settled.current = true;
    const next = normalizeChatTitle(draft);

    onDone();
    if (keep && next.length > 0 && next !== title) onRename(next);
  };

  return (
    <Input
      aria-label={`Rename ${title}`}
      autoFocus
      focusRing={false}
      size="sm"
      xstyle={xstyle}
      value={draft}
      onFocus={(event) => event.currentTarget.select()}
      onValueChange={setDraft}
      onBlur={() => settle(true)}
      onKeyDown={(event) => {
        if (event.key === "Enter") settle(true);
        if (event.key === "Escape") settle(false);
      }}
    />
  );
}
