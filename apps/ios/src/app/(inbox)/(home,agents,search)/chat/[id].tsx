import { useLocalSearchParams } from "expo-router";
import { ChatScreen } from "../../../../chat/chat-screen.tsx";
import { parseSessionId } from "../../../../chat/view-helpers.ts";
import { NotFound } from "../../../../ui/not-found.tsx";
import { firstParam } from "../../../../ui/route-params.ts";

export default function Chat() {
  const session = parseSessionId(firstParam(useLocalSearchParams<{ id: string }>().id));

  if (session === undefined) {
    return <NotFound title="Chat not found" description="This chat doesn’t exist." />;
  }

  return <ChatScreen session={session} />;
}
