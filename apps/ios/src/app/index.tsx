import { useLocalSearchParams } from "expo-router";
import { InboxScreen } from "../inbox/inbox-screen.tsx";
import { firstParam } from "../ui/route-params.ts";

/** The Inbox. `?active=1`, as Siri's Show Active Agents opens it, shows only the active chats. */
export default function Index() {
  const active = firstParam(useLocalSearchParams().active);

  return <InboxScreen activeOnly={active === "1"} />;
}
