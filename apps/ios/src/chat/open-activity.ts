import { Keyboard } from "react-native";
import { router } from "expo-router";
import type { HeadName, SessionId } from "@nyte-ai/sdk";
import { haptic } from "../ui/haptics.ts";

export function openActivity(session: SessionId, head: HeadName | undefined, work: string) {
  Keyboard.dismiss();
  haptic("light");
  router.push({ pathname: "/chat/[id]/run", params: { id: session, head, work } });
}
