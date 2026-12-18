import type { ReactNode } from "react";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { css, html } from "react-strict-dom";
import { Glyph } from "./glyph.tsx";
import { crossfadeTiming } from "./motion.ts";
import { radii, sizes, space, textStyles, tokens } from "./theme.ts";
import { useMountEffect } from "./use-mount-effect.ts";
import { Text } from "@nyte-ai/ui/text";

const SETTLE = { damping: 24, stiffness: 260, mass: 0.9 } as const;

const ENTER_OFFSET = 24;

const DISMISS_DISTANCE = 40;

const DISMISS_VELOCITY = 400;

const RESISTANCE = 0.15;

const CARD_HEIGHT = 56;

/**
 * A floating card for a short notice, shared by error toasts and the waiting banner. It enters
 * from its `edge`, leaves by itself after `shownFor`, and goes when swiped toward that edge. With
 * `onPress` a tap runs it and a chevron trails; without, a tap or the × dismisses it. The parent
 * positions it.
 */
export function NoticeCard({
  edge,
  leading,
  title,
  body,
  shownFor,
  accessibilityHint,
  onPress,
  onDismissed,
}: {
  edge: "top" | "bottom";
  leading: ReactNode;
  title: string;
  body?: string;
  shownFor: number;
  accessibilityHint?: string;
  onPress?: () => void;
  /** Called once the card has left, by any route. */
  onDismissed: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const outward = edge === "top" ? -1 : 1;
  const offset = useSharedValue(reduceMotion ? 0 : ENTER_OFFSET * outward);
  const opacity = useSharedValue(0);

  function dismiss() {
    opacity.set(
      withTiming(0, crossfadeTiming, (finished) => {
        "worklet";

        if (finished === true) scheduleOnRN(onDismissed);
      }),
    );

    if (!reduceMotion) offset.set(withTiming(ENTER_OFFSET * outward, crossfadeTiming));
  }

  function press() {
    if (onPress === undefined) {
      dismiss();

      return;
    }

    onPress();
    onDismissed();
  }

  useMountEffect(() => {
    offset.set(withSpring(0, SETTLE));
    opacity.set(withTiming(1, crossfadeTiming));
    const timer = setTimeout(dismiss, shownFor);

    return () => clearTimeout(timer);
  });

  const gesture = Gesture.Race(
    Gesture.Pan()
      .activeOffsetY([-8, 8])
      .onUpdate((event) => {
        const away = event.translationY * outward > 0;
        offset.set(away ? event.translationY : event.translationY * RESISTANCE);
      })
      .onEnd((event) => {
        const distance = event.translationY * outward;
        const speed = event.velocityY * outward;

        if (distance > DISMISS_DISTANCE || speed > DISMISS_VELOCITY) {
          scheduleOnRN(dismiss);

          return;
        }

        offset.set(withSpring(0, SETTLE));
      }),
    Gesture.Tap().onEnd((_event, success) => {
      if (success) scheduleOnRN(press);
    }),
  );

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ translateY: offset.get() }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessible={onPress !== undefined}
        accessibilityRole={onPress === undefined ? undefined : "button"}
        accessibilityLabel={onPress === undefined ? undefined : title}
        accessibilityHint={accessibilityHint}
        onAccessibilityTap={onPress === undefined ? undefined : press}
        onAccessibilityEscape={dismiss}
        style={animatedStyle}
      >
        <html.div
          role={onPress === undefined ? "alert" : undefined}
          style={[styles.card, onPress !== undefined && styles.pressable]}
        >
          {leading}
          <html.div style={styles.text}>
            <html.span style={[textStyles.content, styles.title]}>{title}</html.span>
            {body === undefined ? null : (
              <Text size="base" tone="secondary" tabular style={styles.body}>
                {body}
              </Text>
            )}
          </html.div>
          {onPress === undefined ? (
            <html.button aria-label={`Dismiss ${title}`} onClick={dismiss} style={styles.dismiss}>
              <Glyph name="xmark" size="chip" tone="secondaryLabel" />
            </html.button>
          ) : (
            <Glyph name="chevron.right" size="chevron" tone="tertiaryLabel" />
          )}
        </html.div>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = css.create({
  card: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    paddingInlineStart: space.gutter,
    paddingInlineEnd: space.control,
    paddingBlock: space.glyphLabel,
    minHeight: CARD_HEIGHT,
    borderRadius: radii.bubble,
    borderCurve: "continuous",
    backgroundColor: tokens.elevated,
    boxShadow: tokens.elevatedShadow,
  },
  pressable: { paddingInlineEnd: space.gutter },
  text: { display: "flex", flexDirection: "column", flexGrow: 1, flexShrink: 1, minWidth: 0 },
  title: { lineClamp: 1, textAlign: "start" },
  body: { lineClamp: 2, textAlign: "start", margin: 0 },
  dismiss: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: sizes.target,
    height: sizes.target,
    backgroundColor: "transparent",
    borderWidth: 0,
  },
});
