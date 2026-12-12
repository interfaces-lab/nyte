import { router } from "expo-router";
import {
  addNotificationResponseReceivedListener,
  clearLastNotificationResponse,
  getLastNotificationResponse,
} from "expo-notifications";
import type { NotificationResponse } from "expo-notifications";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { chatPath } from "./host-path.ts";

const AlertPayload = Type.Object({
  nyte: Type.Object({ server: Type.String(), chat: Type.String() }),
});

const opened = new Set<string>();

/**
 * Opens the chat a tapped server alert is about, on the server that sent it, whether the tap
 * launched the app or found it running. The payload's `nyte` names both, as `push.register`'s
 * docs describe. While the app is in front no alert shows, since the server holds them then.
 */
export function useAlertTaps(): void {
  useMountEffect(() => {
    const last = getLastNotificationResponse();

    if (last !== null) openAlert(last);
    const subscription = addNotificationResponseReceivedListener(openAlert);

    return () => subscription.remove();
  });
}

function openAlert(response: NotificationResponse): void {
  const { identifier, trigger } = response.notification.request;

  if (opened.has(identifier)) return;
  opened.add(identifier);
  clearLastNotificationResponse();

  const payload: unknown = trigger !== null && "payload" in trigger ? trigger.payload : undefined;

  if (!Value.Check(AlertPayload, payload)) return;
  const { server, chat } = payload.nyte;
  router.navigate(`/${chatPath(server, chat)}`);
}
