import type { IdChat } from "@nyte-ai/sdk/server";
import { use } from "react";
import type { ReactElement, RefObject } from "react";
import type { ComposerFocus } from "../composer/composer.tsx";
import { modelsFor } from "../composer/harness.ts";
import { markSideChatRead, SideChatHostContext } from "../side-chat/side-chats.ts";
import { ChatScreen } from "./chat-screen.tsx";

export function SideConversation({
  chat,
  inputRef,
}: {
  readonly chat: IdChat;
  readonly inputRef: RefObject<ComposerFocus | null>;
}): ReactElement | null {
  const host = use(SideChatHostContext);

  if (host === undefined) return null;
  const { connection, parent } = host;

  return (
    <ChatScreen
      {...host.screen}
      modelsView={host.screen.modelsView && modelsFor(host.screen.modelsView, { kind: "chat" })}
      connection={connection}
      chatId={chat}
      sideOf={parent}
      inputRef={inputRef}
      onMarkRead={(read) => void markSideChatRead(connection, parent, read).catch(() => undefined)}
    />
  );
}
