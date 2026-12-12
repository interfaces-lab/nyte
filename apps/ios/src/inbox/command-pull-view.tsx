import { createContext, use, useEffect } from "react";
import type { ReactNode } from "react";
import { AppState, StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { html } from "react-strict-dom";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { useKeyboardHeight } from "../ui/keyboard.tsx";
import { space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { useShown } from "../workspace/pane.ts";
import type { NativeScrollEvent } from "react-native";

const COMMAND_REVEAL = 52;
const FOLLOW = 40;
const ARM = 64;
const DISARM = 54;
const FADE_FROM = 10;
const FADE_TO = 34;

function commandPullDistance(
  { contentOffset, contentInset }: Pick<NativeScrollEvent, "contentOffset" | "contentInset">,
  adjustedTopInset = 0,
): number {
  "worklet";
  const topInset = contentInset.top > 0 ? contentInset.top : adjustedTopInset;
  return Math.max(0, -(contentOffset.y + topInset));
}

function commandPullFeedback(distance: number, armed: boolean) {
  "worklet";
  const pulled = Math.max(0, distance);
  const remaining = Math.max(0, (ARM - pulled) / (ARM - FOLLOW));
  return {
    travel: pulled <= FOLLOW ? pulled : COMMAND_REVEAL - (COMMAND_REVEAL - FOLLOW) * remaining ** 2,
    opacity: Math.min(1, Math.max(0, (pulled - FADE_FROM) / (FADE_TO - FADE_FROM))),
    armed: pulled >= (armed ? DISARM : ARM),
  };
}

const RETURN = { duration: 180, easing: Easing.out(Easing.cubic) } as const;
const FADE = { duration: 100 } as const;

interface Pull {
  travel: SharedValue<number>;
  opacity: SharedValue<number>;
  armed: SharedValue<boolean>;
}
const PullContext = createContext<Pull | undefined>(undefined);

function usePull() {
  const pull = use(PullContext);
  if (!pull) throw new Error("Command pull requires the inbox tab stack.");
  return pull;
}

/** The native toolbar lives outside the screen. Move its stack, then cancel that transform
 * inside each screen so the scroll view supplies the only content motion. */
export function CommandPullHost({ children, top }: { children: ReactNode; top: number }) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const travel = useSharedValue(0);
  const opacity = useSharedValue(0);
  const armed = useSharedValue(false);
  const shift = useAnimatedStyle(() => ({ transform: [{ translateY: travel.get() }] }));
  const cue = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ translateY: (travel.get() - COMMAND_REVEAL) / 2 }],
  }));
  const ready = useDerivedValue(() => {
    const target = armed.get() ? 1 : 0;
    return reduced ? target : withTiming(target, FADE);
  });
  const pullStyle = useAnimatedStyle(() => ({ opacity: 1 - ready.get() }));
  const releaseStyle = useAnimatedStyle(() => ({ opacity: ready.get() }));
  return (
    <PullContext value={{ travel, opacity, armed }}>
      <View style={[frame.root, { backgroundColor: theme.paper }]}>
        <Animated.View style={[frame.root, shift]}>{children}</Animated.View>
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[frame.indicator, { top }]}
        >
          <Animated.View style={[frame.root, cue]}>
            <Animated.View style={[frame.label, pullStyle]}>
              <Glyph name="magnifyingglass" size="activity" />
              <html.span style={[textStyles.cardButton, textTones.secondaryLabel]}>
                Pull to search
              </html.span>
            </Animated.View>
            <Animated.View style={[frame.label, releaseStyle]}>
              <Glyph name="magnifyingglass" size="activity" tone="link" />
              <html.span style={[textStyles.cardButton, textTones.link]}>
                Release to search
              </html.span>
            </Animated.View>
          </Animated.View>
        </View>
      </View>
    </PullContext>
  );
}

export function CommandPullContent({ children }: { children: ReactNode }) {
  const { travel } = usePull();
  const stable = useAnimatedStyle(() => ({ transform: [{ translateY: -travel.get() }] }));
  return <Animated.View style={[frame.root, stable]}>{children}</Animated.View>;
}

/** Only a finger dragging past the top can arm a command. Momentum and keyboard dismissal can't. */
export function useCommandPull(open: () => void, adjustedTopInset = 0) {
  const { travel, opacity, armed } = usePull();
  const visible = useShown();
  const reduced = useReducedMotion();
  const keyboard = useKeyboardHeight();
  const dragging = useSharedValue(false);
  const ticked = useSharedValue(false);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- native scroll views may lose their end-drag event on interruption or navigation
  useEffect(() => {
    if (!visible) return;
    const cancel = () => {
      if (!dragging.get()) return;
      dragging.set(false);
      armed.set(false);
      opacity.set(0);
      travel.set(0);
    };
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") cancel();
    });
    return () => {
      sub.remove();
      cancel();
    };
  }, [visible, dragging, armed, opacity, travel]);

  return useAnimatedScrollHandler({
    onBeginDrag: () => {
      const eligible = visible && keyboard.get() === 0;
      dragging.set(eligible);
      if (eligible) armed.set(false);
      ticked.set(false);
    },
    onScroll: (event) => {
      if (!dragging.get()) return;
      const distance = commandPullDistance(event, adjustedTopInset);
      const next = commandPullFeedback(distance, armed.get());
      travel.set(next.travel);
      opacity.set(next.opacity);
      armed.set(next.armed);
      if (next.armed && !ticked.get()) {
        ticked.set(true);
        scheduleOnRN(haptic, "selection");
      }
    },
    onEndDrag: (event) => {
      if (!dragging.get()) return;
      const release = commandPullFeedback(
        commandPullDistance(event, adjustedTopInset),
        armed.get(),
      );
      dragging.set(false);
      opacity.set(reduced ? 0 : withTiming(0, FADE));
      travel.set(reduced ? 0 : withTiming(0, RETURN));
      if (release.armed && visible && keyboard.get() === 0) {
        if (!ticked.get()) scheduleOnRN(haptic, "selection");
        scheduleOnRN(open);
      }
    },
  });
}

const frame = StyleSheet.create({
  root: { flex: 1 },
  indicator: {
    position: "absolute",
    left: 0,
    right: 0,
    height: COMMAND_REVEAL,
    overflow: "hidden",
  },
  label: {
    ...StyleSheet.absoluteFill,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.control,
  },
});
