import type { Connection } from "@nyte-ai/sdk/connect";
import type { IdChat } from "@nyte-ai/sdk/server";
import type { ReactElement, ReactNode } from "react";
import { SideChatHostContext } from "../side-chat/side-chats.ts";
import type { SideChatHost } from "../side-chat/side-chats.ts";
import { WorkbenchStage } from "../workbench/workbench-stage.tsx";
import { useChatStage } from "./published-stage.ts";
import { SideConversation } from "./chat-screen.tsx";

/**
 * The chat panes beside the focused chat's workbench, each a card on the window. The workbench
 * opens the folder of the chat the person is looking at and lists its runs; its Side Chat tab
 * draws that chat's side chats. The panes themselves sit outside that side chat host, as each chat
 * is its own host.
 */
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
  /** The focused pane's chat, or undefined on a New Chat. */
  readonly chatId: IdChat | undefined;
  readonly fallbackFolder: string | undefined;
  readonly mac: boolean;
  /** The narrowest the chat panes get, which the workbench leaves them. */
  readonly chatMinWidth?: number;
  readonly screen: SideChatHost["screen"];
  readonly children: ReactNode;
}): ReactElement {
  const stage = useChatStage(chatId);
  const folder = chatId === undefined ? undefined : (stage?.folder ?? fallbackFolder);

  const host: SideChatHost | undefined =
    chatId === undefined || folder === undefined
      ? undefined
      : { connection, parent: chatId, folder, screen, Conversation: SideConversation };

  return (
    <SideChatHostContext value={host}>
      <WorkbenchStage
        connection={connection}
        folder={folder}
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
