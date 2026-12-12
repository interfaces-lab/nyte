import { useLocalSearchParams } from "expo-router";
import { ChatScreen } from "../../../../chat/chat-screen.tsx";
import { NotFound } from "../../../../ui/not-found.tsx";
import { firstParam } from "../../../../ui/route-params.ts";

export default function Chat() {
  const chat = firstParam(useLocalSearchParams<{ id: string }>().id);

  if (chat === undefined || chat === "") {
    return <NotFound title="Chat not found" description="This chat doesn’t exist." />;
  }

  return <ChatScreen chat={chat} />;
}
