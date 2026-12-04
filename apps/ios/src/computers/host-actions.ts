import { router } from "expo-router";
import { Alert } from "react-native";
import { toast } from "../ui/toast.tsx";
import { forgetConfirm } from "./connect-copy.ts";
import type { SavedHost } from "./connection.ts";
import { forgetHost, savedHosts, switchHost } from "./host-runtime.ts";

/** Closes every sheet, then makes `host` the active host. The stack mounts again for it at the Inbox. */
export function openHost(host: SavedHost): void {
  router.dismissTo("/");
  void switchHost(host);
}

/**
 * Asks before forgetting `host`, then removes it and everything this iPhone saved for it. Forgetting
 * the active host closes every sheet first, since the app then opens another host or pairing.
 */
export function confirmForget(host: SavedHost): void {
  const copy = forgetConfirm(host.name);

  Alert.alert(copy.title, copy.body, [
    { text: "Cancel", style: "cancel" },
    { text: "Forget", style: "destructive", onPress: () => forget(host) },
  ]);
}

function forget(host: SavedHost): void {
  const saved = savedHosts.getSnapshot();

  if (saved.kind === "saved" && saved.active.id === host.id) router.dismissTo("/");

  void forgetHost(host).catch(() => toast.error(`Couldn’t forget ${host.name}`, "Try again."));
}
