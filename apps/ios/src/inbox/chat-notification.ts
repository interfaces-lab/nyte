import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState } from "react-native";
import { usePathname } from "expo-router";
import { useSettingsFeed } from "@nyte-ai/sdk/react";
import type { IdChat } from "@nyte-ai/sdk/server";
import { planAttention, readAlertSettings } from "@nyte-ai/sdk/view";
import type { AttentionDelivery, AttentionSeen } from "@nyte-ai/sdk/view";
import { useHost } from "../computers/host-context.tsx";
import { haptic } from "../ui/haptics.ts";
import type { RunState } from "../ui/run-state.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { useServerFeeds, withPinned } from "./server-feeds.tsx";

/** A chat that finished or failed while the app was in front, shown as a card above the tabs. */
export interface ChatNotification {
  readonly id: string;
  readonly chat: IdChat;
  readonly title: string;
  readonly body: string;
  readonly status: RunState;
}

let shown: ChatNotification | undefined;

let serial = 0;

const listeners = new Set<() => void>();

/**
 * Tells the person, while the app is in front, when a chat they aren't looking at finishes or
 * fails, as the server's `notifications.*` settings choose. The app holds `push.foreground`
 * then, so the server sends no alert; in the background its alerts tell it instead. A chat that
 * waits on the person is the waiting banner's to tell. Nothing is told until every feed has been
 * read once, so what was already so when the app connected says nothing.
 */
export function useChatNotifications(): void {
  const { connection } = useHost();
  const { chats, activity } = useServerFeeds();
  const settings = useSettingsFeed(connection);
  const looking = /^\/chat\/([^/]+)/u.exec(usePathname())?.[1];
  const [since] = useState(() => Date.now());
  const seen = useRef<AttentionSeen>(undefined);
  const listed = chats.status === "ready" ? chats.data : undefined;
  const records = activity.status === "ready" ? activity.data.records : undefined;
  const switches = settings.status === "ready" ? settings.data.settings : undefined;

  const deliver = useEffectEvent((deliveries: readonly AttentionDelivery[]) => {
    if (AppState.currentState !== "active") return;

    for (const delivery of deliveries) {
      if (delivery.state === "waiting" || delivery.chat === looking) continue;
      haptic(delivery.state === "failed" ? "error" : "success");
      AccessibilityInfo.announceForAccessibility(`${delivery.title}: ${delivery.body}`);
      serial += 1;
      show({
        id: `${delivery.chat}:${String(serial)}`,
        chat: delivery.chat,
        title: delivery.title,
        body: delivery.body,
        status: delivery.state === "failed" ? "failed" : "finished",
      });
    }
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- tells each change the server's feeds report once
  useEffect(() => {
    if (listed === undefined || records === undefined || switches === undefined) return;
    const plan = planAttention({
      previous: seen.current,
      rows: withPinned(listed),
      records,
      settings: readAlertSettings(switches),
      since,
    });
    seen.current = plan.seen;
    deliver(plan.deliveries);
  }, [listed, records, switches, since]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- opening the chat answers its card
  useEffect(() => {
    if (looking !== undefined && shown?.chat === looking) show(undefined);
  }, [looking]);

  useMountEffect(() => () => show(undefined));
}

/** The card to show, until it is dismissed or another replaces it. */
export function useChatNotification(): ChatNotification | undefined {
  return useSyncExternalStore(subscribe, () => shown);
}

export function dismissChatNotification(): void {
  show(undefined);
}

function show(next: ChatNotification | undefined): void {
  if (shown === next) return;
  shown = next;

  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}
