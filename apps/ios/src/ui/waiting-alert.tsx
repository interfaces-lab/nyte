import { useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState, StyleSheet } from "react-native";
import { router, usePathname } from "expo-router";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import { useSessions } from "../computers/live.ts";
import { needsInput } from "../inbox/sessions.ts";
import { Glyph, StateGlyph } from "./glyph.tsx";
import { haptic } from "./haptics.ts";
import { crossfade } from "./motion.ts";
import { layout, radii, textStyles, tokens } from "./theme.ts";
import { useMountEffect } from "./use-mount-effect.ts";

const INBOX_PAGE = 50;

const SHOWN_MS = 5000;

const ENTER_OFFSET = -24;

const DISMISS_TRANSLATION = -24;

const DISMISS_VELOCITY = -400;

const SPRING = { damping: 24, stiffness: 260, mass: 0.9 } as const;

const CARD_HEIGHT = 56;

const CARD_BLOCK = 6;

function subscribeToAppState(listener: () => void) {
  const subscription = AppState.addEventListener("change", listener);

  return () => subscription.remove();
}

/**
 * A banner at the top when another chat starts waiting on the person: once per transition, never
 * for the chat on screen and never while the app is in the background.
 */
export function WaitingAlert() {
  const { client } = useHost();
  const sessions = useSessions(client, { parents: { kind: "roots" }, limit: INBOX_PAGE })?.sessions;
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
  const reduced = useReducedMotion();
  const offset = useSharedValue(reduced ? 0 : ENTER_OFFSET);
  const opacity = useSharedValue(0);
  const title = `${session.name === null || session.name === "" ? "New chat" : session.name} needs you`;

  const dismiss = () => {
    opacity.set(
      withTiming(0, crossfade, (finished) => {
        "worklet";

        if (finished === true) scheduleOnRN(onDone);
      }),
    );

    if (!reduced) offset.set(withTiming(ENTER_OFFSET, crossfade));
  };

  const openChat = () => {
    onDone();
    router.push(`/chat/${session.id}`);
  };

  useMountEffect(() => {
    haptic("warning");
    AccessibilityInfo.announceForAccessibility(title);
    offset.set(withSpring(0, SPRING));
    opacity.set(withTiming(1, crossfade));
    const timer = setTimeout(dismiss, SHOWN_MS);

    return () => clearTimeout(timer);
  });

  const gesture = Gesture.Race(
    Gesture.Pan()
      .activeOffsetY([-8, 8])
      .onUpdate((event) => {
        offset.set(event.translationY < 0 ? event.translationY : event.translationY * 0.15);
      })
      .onEnd((event) => {
        if (event.translationY < DISMISS_TRANSLATION || event.velocityY < DISMISS_VELOCITY) {
          scheduleOnRN(dismiss);
        } else {
          offset.set(withSpring(0, SPRING));
        }
      }),
    Gesture.Tap().onEnd((_event, success) => {
      if (success) scheduleOnRN(openChat);
    }),
  );

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ translateY: offset.get() }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessible
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityHint="Opens the chat"
        onAccessibilityTap={openChat}
        onAccessibilityEscape={dismiss}
        style={[host.banner, { top: insets.top + layout.controlGap }, animatedStyle]}
      >
        <html.div style={styles.card}>
          <StateGlyph state="needsYou" />
          <html.span style={[textStyles.content, styles.title]}>{title}</html.span>
          <Glyph name="chevron.right" size="chevron" tone="tertiaryLabel" />
        </html.div>
      </Animated.View>
    </GestureDetector>
  );
}

const host = StyleSheet.create({
  banner: { position: "absolute", left: layout.gutter, right: layout.gutter, zIndex: 10 },
});

const styles = css.create({
  card: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: layout.slotGap,
    paddingInline: layout.gutter,
    paddingBlock: CARD_BLOCK,
    minHeight: CARD_HEIGHT,
    borderRadius: radii.bubble,
    borderCurve: "continuous",
    backgroundColor: tokens.elevated,
    boxShadow: tokens.elevatedShadow,
  },
  title: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
});
