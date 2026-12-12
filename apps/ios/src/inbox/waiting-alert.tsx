import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AccessibilityInfo, AppState, StyleSheet, View } from "react-native";
import { router, usePathname } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { chatAlert, chatAsks, chatDisplayTitle } from "@nyte-ai/sdk/view";
import { haptic } from "../ui/haptics.ts";
import { NoticeCard } from "../ui/notice-card.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { space } from "../ui/theme.ts";
import { needsYou } from "../activity/attention.ts";
import { useWatchedChats } from "./inbox-data.ts";
import { useServerFeeds } from "./server-feeds.tsx";

const SHOWN_MS = 5000;

/**
 * Chats and Folders already show persistent request dots. Announce each new ask once there, a
 * second question in a chat that already waited included, and offer a shortcut to the waiting
 * chat when the person is elsewhere.
 */
export function WaitingAlert() {
  const { chats, marks, ready } = useWatchedChats();
  const asked = useAskKeys();
  const path = usePathname();
  const open = /^\/chat\/([^/]+)/u.exec(path)?.[1];
  const onList =
    path === "/" || path === "/projects" || path === "/search" || path.startsWith("/project/");
  const [alert, setAlert] = useState<{ serial: number; session: ChatsRow }>();
  const seen = useRef<ReadonlySet<string>>(undefined);
  const waiting = ready ? chats.filter((row) => needsYou(row, marks)) : undefined;
  const waitingKeys = waiting?.map(asked).join();

  const noteArrivals = useEffectEvent(() => {
    if (waiting === undefined) return;
    const before = seen.current;
    seen.current = new Set(waiting.map(asked));

    if (before === undefined || AppState.currentState !== "active") return;
    const arrived = waiting.find((session) => !before.has(asked(session)) && session.id !== open);

    if (arrived === undefined) return;
    haptic("warning");
    AccessibilityInfo.announceForAccessibility(requestTitle(arrived));
    if (onList) return;
    setAlert((current) => ({ serial: (current?.serial ?? 0) + 1, session: arrived }));
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reacts to the host's list: a chat that newly waits raises the banner once
  useEffect(() => noteArrivals(), [waitingKeys]);

  const stillWaiting =
    waiting === undefined || waiting.some((session) => session.id === alert?.session.id);

  if (alert === undefined) return null;
  if (onList || alert.session.id === open || !stillWaiting) {
    setAlert(undefined);
    return null;
  }

  return (
    <WaitingBanner key={alert.serial} session={alert.session} onDone={() => setAlert(undefined)} />
  );
}

function useAskKeys(): (row: ChatsRow) => string {
  const { chats, activity } = useServerFeeds();
  const rows = chats.status === "ready" ? [...chats.data.chats, ...(chats.data.pinned ?? [])] : [];
  const asks = chatAsks(activity.status === "ready" ? activity.data.records : []);
  const asksBelow = new Set(
    rows.flatMap((row) => (row.parent !== undefined && asks.has(row.id) ? [row.parent] : [])),
  );

  return (row) => `${row.id}:${chatAlert(row, asks, asksBelow).key}`;
}

function requestTitle(session: ChatsRow) {
  return `${chatDisplayTitle(session)} needs you`;
}

function WaitingBanner({ session, onDone }: { session: ChatsRow; onDone: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" style={[host.banner, { top: insets.top + space.control }]}>
      <NoticeCard
        edge="top"
        leading={<StatusGlyph status="needsYou" />}
        title={requestTitle(session)}
        shownFor={SHOWN_MS}
        accessibilityHint="Opens the chat"
        onPress={() => router.navigate(`/chat/${session.id}`)}
        onDismissed={onDone}
      />
    </View>
  );
}

const host = StyleSheet.create({
  banner: { position: "absolute", left: space.gutter, right: space.gutter, zIndex: 10 },
});
