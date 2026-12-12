import { useLocalSearchParams } from "expo-router";
import { InboxScreen } from "../../../inbox/inbox-screen.tsx";
import { firstParam } from "../../../ui/route-params.ts";

/** Launch and Siri's `?active=1` both land directly on work in progress. */
export default function Chats() {
  const active = firstParam(useLocalSearchParams().active);

  return <InboxScreen show={active === "0" ? "all" : "active"} composer />;
}
