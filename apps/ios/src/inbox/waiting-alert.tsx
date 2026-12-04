import { useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState, StyleSheet, View } from "react-native";
import { router, usePathname } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SessionInfo } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import { useSessions } from "../computers/live.ts";
import { haptic } from "../ui/haptics.ts";
import { NoticeCard } from "../ui/notice-card.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { space } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { needsInput } from "./sessions.ts";

const INBOX_PAGE = 50;

const SHOWN_MS = 5000;

function subscribeToAppState(listener: () => void) {
  const subscription = AppState.addEventListener("change", listener);

  return () => subscription.remove();
}

/**
 * A banner at the top when another chat starts waiting on the person: once per transition, never
 * for the chat on screen and never while the app is in the background.
 */
export function WaitingAlert() {
  const sessions = useSessions(useHost().client, {
    parents: { kind: "roots" },
    limit: INBOX_PAGE,
  })?.sessions;
  const open = /^\/chat\/([^/]+)/u.exec(usePathname())?.[1];
  const appState = useSyncExternalStore(subscribeToAppState, () => AppState.currentState);
  const [seen, setSeen] = useState<readonly string[]>();
  const [alert, setAlert] = useState<{ serial: number; session: SessionInfo }>();
  const waiting = sessions?.filter(needsInput) ?? [];
  const ids = waiting.map((session) => session.id);

  const settled =
    alert !== undefined &&
    sessions !== undefined &&
    (alert.session.id === open || !ids.includes(alert.session.id));

  if (settled) setAlert(undefined);

  if (sessions !== undefined && ids.join() !== seen?.join()) {
    setSeen(ids);

    const arrived =
      seen === undefined || appState !== "active"
        ? undefined
        : waiting.find((session) => !seen.includes(session.id) && session.id !== open);

    if (arrived !== undefined) setAlert({ serial: (alert?.serial ?? 0) + 1, session: arrived });
  }

  if (alert === undefined || settled) return null;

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
        onPress={() => router.push(`/chat/${session.id}`)}
        onDismissed={onDone}
      />
    </View>
  );
}

const host = StyleSheet.create({
  banner: { position: "absolute", left: space.gutter, right: space.gutter, zIndex: 10 },
});
