import { useLocalSearchParams } from "expo-router";
import { ChatContainer } from "../../chat/chat-container.tsx";
import { parseSessionId } from "../../chat/view-helpers.ts";
import { NotFound } from "../../ui/not-found.tsx";
import { firstParam } from "../../ui/route-params.ts";

export default function Chat() {
  const sessionId = parseSessionId(firstParam(useLocalSearchParams<{ id: string }>().id));

  if (sessionId === undefined) {
    return <NotFound title="Chat not found" description="This chat doesn’t exist." />;
  }

  return <ChatContainer sessionId={sessionId} />;
}
