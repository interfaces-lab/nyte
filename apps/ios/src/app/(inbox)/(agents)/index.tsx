import { useLocalSearchParams } from "expo-router";
import { InboxScreen } from "../../../inbox/inbox-screen.tsx";
import { firstParam } from "../../../ui/route-params.ts";

/** Launch shows every chat. Siri's `?active=1` lands directly on work in progress. */
export default function Chats() {
  const active = firstParam(useLocalSearchParams().active);

  return <InboxScreen show={active === "1" ? "active" : "all"} composer />;
}
