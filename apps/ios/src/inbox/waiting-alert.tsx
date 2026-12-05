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
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { INBOX_WINDOW, needsYou } from "../activity/attention.ts";

const SHOWN_MS = 5000;

/**
 * A banner at the top when another chat starts waiting on the person: once per transition, never
 * for the chat on screen and never while the app is in the background. It hides once its chat is
 * open or no longer waiting.
 */
export function WaitingAlert() {
  const sessions = useSessions(useHost().client, INBOX_WINDOW)?.sessions;
  const open = /^\/chat\/([^/]+)/u.exec(usePathname())?.[1];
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
    setAlert((current) => ({ serial: (current?.serial ?? 0) + 1, session: arrived }));
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reacts to the host's list: a chat that newly waits raises the banner once
  useEffect(() => noteArrivals(), [waitingIds]);

  const stillWaiting =
    waiting === undefined || waiting.some((session) => session.id === alert?.session.id);

  if (alert === undefined || alert.session.id === open || !stillWaiting) return null;

  return (
    <WaitingBanner key={alert.serial} session={alert.session} onDone={() => setAlert(undefined)} />
  );
}

function WaitingBanner({ session, onDone }: { session: SessionInfo; onDone: () => void }) {
  const insets = useSafeAreaInsets();
  const title = `${session.name === null || session.name === "" ? "New chat" : session.name} needs you`;

  useMountEffect(() => {
    haptic("warning");
    AccessibilityInfo.announceForAccessibility(title);
  });

  return (
    <View pointerEvents="box-none" style={[host.banner, { top: insets.top + space.control }]}>
      <NoticeCard
        edge="top"
        leading={<StatusGlyph status="needsYou" />}
        title={title}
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
