import { router } from "expo-router";
import { Alert } from "react-native";
import { toast } from "../ui/toast.tsx";
import { forgetConfirm } from "./connect-copy.ts";
import type { SavedHost } from "@nyte-ai/sdk/connect";
import { activeHostId, forgetHost, switchHost } from "./host-context.tsx";

export function openHost(host: SavedHost): void {
  router.dismissTo("/");
  void switchHost(host).catch(() => toast.error(`Couldn’t switch to ${host.name}`, "Try again."));
}

export function confirmForget(host: SavedHost): void {
  const copy = forgetConfirm(host.name);

  Alert.alert(copy.title, copy.body, [
    { text: "Cancel", style: "cancel" },
    { text: "Forget", style: "destructive", onPress: () => forget(host) },
  ]);
}

function forget(host: SavedHost): void {
  if (activeHostId() === host.id) router.dismissTo("/");
  void forgetHost(host).catch(() => toast.error(`Couldn’t forget ${host.name}`, "Try again."));
}
