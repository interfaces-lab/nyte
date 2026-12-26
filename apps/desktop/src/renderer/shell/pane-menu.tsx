import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { Input } from "@nyte-ai/ui/input";
import { useRef, useState } from "react";
import type { ComponentProps, ReactElement } from "react";
import { composes } from "../lib/composing.ts";
import { normalizeChatTitle } from "../sidebar/sidebar.tsx";
import type { ReadFamily } from "../sidebar/delete-chat.tsx";

export interface PaneChatActions {
  readonly onPinChat: (chatId: IdChat, pinned: boolean) => void;
  readonly onRenameChat: (chatId: IdChat, title: string) => void;
  readonly onForkChat: (chatId: IdChat) => void;
  readonly onArchiveChat: (chatId: IdChat, archived: boolean) => void;
  readonly onDeleteChat: (chatId: IdChat) => void;
  readonly settler: (chat: ChatsRow) => (() => void) | undefined;
  readonly readFamily: ReadFamily;
}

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
        if (composes(event.nativeEvent)) return;
        if (event.key === "Enter") settle(true);
        if (event.key === "Escape") settle(false);
      }}
    />
  );
}
