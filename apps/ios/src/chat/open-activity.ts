import { Keyboard } from "react-native";
import { router } from "expo-router";
import type { IdChat, IdEntry } from "@nyte-ai/sdk/server";
import { haptic } from "../ui/haptics.ts";

/** Opens the run sheet: every step of the turn `turn` of `chat`, as its run took them. */
export function openActivity(chat: IdChat, turn: IdEntry) {
  Keyboard.dismiss();
  haptic("light");
  router.push({ pathname: "/chat/[id]/run", params: { id: chat, turn } });
}
