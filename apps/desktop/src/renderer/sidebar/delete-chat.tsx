import type { IdChat } from "@nyte-ai/sdk/server";
import { ConfirmDialog, createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { useState } from "react";
import type { ComponentProps, ReactElement } from "react";

export interface ChatFamily {
  readonly subagents: number;
  readonly sideChats: number;
  readonly more: boolean;
}

export type ReadFamily = (chatId: IdChat) => Promise<ChatFamily>;

const counted = (count: number, name: string, more: boolean): string =>
  `${String(count)}${more ? " or more" : ""} ${name}${count === 1 && !more ? "" : "s"}`;

export function deletedText(family: ChatFamily | undefined): string {
  const { subagents = 0, sideChats = 0, more = false } = family ?? {};
  const others = [
    ...(subagents === 0 ? [] : [counted(subagents, "subagent", more)]),
    ...(sideChats === 0 ? [] : [counted(sideChats, "side chat", more)]),
  ];

  return others.length === 0
    ? "the chat and its history"
    : `the chat, its ${others.join(" and ")}, and their history`;
}

export interface DeleteChatQuestion {
  readonly ask: () => void;
  readonly dialog: ReactElement;
}

export function useDeleteChat({
  chatId,
  ended,
  readFamily,
  finalFocus,
  onDelete,
}: {
  readonly chatId: IdChat;
  readonly ended: boolean;
  readonly readFamily: ReadFamily | undefined;
  readonly finalFocus?: ComponentProps<typeof ConfirmDialog>["finalFocus"];
  readonly onDelete: (chatId: IdChat) => void;
}): DeleteChatQuestion {
  const [handle] = useState(() => createConfirmHandle<"delete">());
  const [family, setFamily] = useState<ChatFamily>();
  const deleted = deletedText(family);

  return {
    ask: () => {
      handle.openWithPayload("delete");
      readFamily?.(chatId).then(setFamily, () => undefined);
    },
    dialog: (
      <ConfirmDialog handle={handle} finalFocus={finalFocus}>
        {() => ({
          title: "Delete this chat?",
          confirmLabel: ended ? "Delete Chat" : "Stop and Delete",
          description: ended
            ? `This deletes ${deleted}. This can't be undone.`
            : `The chat is still working. This stops its agent, subagents and commands, then deletes ${deleted}. This can't be undone.`,
          onConfirm: () => {
            handle.close();
            onDelete(chatId);
          },
        })}
      </ConfirmDialog>
    ),
  };
}
