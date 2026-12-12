import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AccessibilityInfo, AppState, StyleSheet, View } from "react-native";
import { router, usePathname } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SessionId, SessionInfo } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import { useSessions } from "../computers/live.ts";
import { haptic } from "../ui/haptics.ts";
import { NoticeCard } from "../ui/notice-card.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { space } from "../ui/theme.ts";
import { INBOX_WINDOW, needsYou } from "../activity/attention.ts";

const SHOWN_MS = 5000;

/**
 * Chats and Folders already show persistent request dots. Announce arrivals once there,
 * and offer a shortcut to the waiting chat when the person is elsewhere.
 */
export function WaitingAlert() {
  const sessions = useSessions(useHost().client, INBOX_WINDOW)?.sessions;
  const path = usePathname();
  const open = /^\/chat\/([^/]+)/u.exec(path)?.[1];
  const onList =
    path === "/" || path === "/projects" || path === "/search" || path.startsWith("/project/");
  const [alert, setAlert] = useState<{ serial: number; session: SessionInfo }>();
  const seen = useRef<ReadonlySet<SessionId>>(undefined);
  const waiting = sessions?.filter(needsYou);
  const waitingIds = waiting?.map((session) => session.id).join();

  const noteArrivals = useEffectEvent(() => {
    if (waiting === undefined) return;
    const before = seen.current;
    seen.current = new Set(waiting.map((session) => session.id));

    if (before === undefined || AppState.currentState !== "active") return;
    const arrived = waiting.find((session) => !before.has(session.id) && session.id !== open);

    if (arrived === undefined) return;
    haptic("warning");
    AccessibilityInfo.announceForAccessibility(requestTitle(arrived));
    if (onList) return;
    setAlert((current) => ({ serial: (current?.serial ?? 0) + 1, session: arrived }));
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reacts to the host's list: a chat that newly waits raises the banner once
  useEffect(() => noteArrivals(), [waitingIds]);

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

function requestTitle(session: SessionInfo) {
  return `${session.name || "New chat"} needs you`;
}

function WaitingBanner({ session, onDone }: { session: SessionInfo; onDone: () => void }) {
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
