import type { Connection } from "@nyte-ai/sdk/connect";
import type { IdChat } from "@nyte-ai/sdk/server";
import type { ReactElement, ReactNode } from "react";
import { SideChatHostContext } from "../side-chat/side-chats.ts";
import type { SideChatHost } from "../side-chat/side-chats.ts";
import { WorkbenchStage } from "../workbench/workbench-stage.tsx";
import { useChatStage } from "../shared/published-stage.ts";
import { SideConversation } from "./side-conversation.tsx";

export function ChatStage({
  connection,
  chatId,
  fallbackFolder,
  mac,
  chatMinWidth,
  screen,
  children,
}: {
  readonly connection: Connection;
  readonly chatId: IdChat | undefined;
  readonly fallbackFolder: string | undefined;
  readonly mac: boolean;
  readonly chatMinWidth?: number;
  readonly screen: SideChatHost["screen"];
  readonly children: ReactNode;
}): ReactElement {
  const stage = useChatStage(chatId);
  const folder = stage?.folder ?? fallbackFolder;

  const host: SideChatHost | undefined =
    chatId === undefined || folder === undefined
      ? undefined
      : { connection, parent: chatId, folder, screen, Conversation: SideConversation };

  return (
    <SideChatHostContext value={host}>
      <WorkbenchStage
        connection={connection}
        folder={folder}
        chat={host?.parent}
        runs={stage?.runs}
        mac={mac}
        chatMinWidth={chatMinWidth}
        card
      >
        <SideChatHostContext value={undefined}>{children}</SideChatHostContext>
      </WorkbenchStage>
    </SideChatHostContext>
  );
}
