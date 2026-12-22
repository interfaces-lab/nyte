import { useLocalSearchParams } from "expo-router";
import { InboxScreen } from "../../../inbox/inbox-screen.tsx";
import { firstParam } from "../../../ui/route-params.ts";

export default function Chats() {
  const active = firstParam(useLocalSearchParams().active);

  return <InboxScreen show={active === "1" ? "active" : "all"} composer />;
}
