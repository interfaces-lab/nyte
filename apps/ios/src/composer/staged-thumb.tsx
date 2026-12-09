import { useEffect, useEffectEvent, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { css, html } from "react-strict-dom";
import { Loader } from "../ui/loader.tsx";
import { crossfadeTiming } from "../ui/motion.ts";
import { useTheme, iconSizes, radii } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { STRIP } from "./composer-geometry.ts";

const REMOVE = { size: 22, ring: 2, offset: -6, mark: 9 } as const;

const REMOVE_SLOP = { top: 6, right: 6, bottom: 4, left: 4 } as const;

const PREPARING_OPACITY = 0.55;

const ENTER = { damping: 16, stiffness: 140, mass: 0.7 } as const;

const COLLAPSE = { duration: 240, easing: Easing.inOut(Easing.cubic) } as const;

/**
 * A photo in the capsule's strip. It springs in, or appears at once under a copy flying into its
 * slot, and folds away once `leaving`. While `pending` it shows the library's copy under a spinner
 * until its JPEG is ready. Tapping a ready one opens markup.
 */
export function StagedThumb({
  uri,
  index,
  hidden,
  pending,
  leaving,
  disabled,
  onMarkUp,
  onRemove,
  onRemoved,
}: {
  uri: string;
  index: number;
  /** Whether a flying copy covers it, which also skips its entrance. */
  hidden: boolean;
  pending: boolean;
  leaving: boolean;
  disabled: boolean;
  onMarkUp: () => void;
  /** Asks for the photo to leave; the strip answers with `leaving`. */
  onRemove: () => void;
  /** The thumbnail has folded away. */
  onRemoved: () => void;
}) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const coveredOnArrival = useState(hidden)[0];
  const enter = useSharedValue(coveredOnArrival ? 1 : 0);
  const collapse = useSharedValue(1);
  const number = index + 1;

  useMountEffect(() => {
    if (coveredOnArrival) return;
    enter.set(reduced ? withTiming(1, crossfadeTiming) : withSpring(1, ENTER));
  });

  const notifyRemoved = useEffectEvent(() => onRemoved());

  // oxlint-disable-next-line nyte-code/no-direct-effect -- folds the thumbnail away when the strip marks it leaving, whoever asked: its own remove button, a tray tile or a grid cell
  useEffect(() => {
    if (!leaving) return;
    const removed = (finished?: boolean) => {
      "worklet";

      if (finished === true) scheduleOnRN(notifyRemoved);
    };

    collapse.set(withTiming(0, reduced ? crossfadeTiming : COLLAPSE, removed));
  }, [leaving, reduced, collapse]);

  const style = useAnimatedStyle(() => {
    const shown = enter.get() * collapse.get();

    if (reduced) return { width: STRIP.thumb, opacity: shown };

    return {
      width: STRIP.thumb * collapse.get(),
      marginRight: -STRIP.gap * (1 - collapse.get()),
      opacity: shown,
      transform: [{ scale: (0.7 + 0.3 * enter.get()) * (0.6 + 0.4 * collapse.get()) }],
    };
  });

  return (
    <Animated.View style={[frame.thumb, style]}>
      <View style={[frame.fill, hidden && frame.hidden]}>
        <html.button
          aria-label={
            pending ? `Preparing photo ${String(number)}` : `Mark up photo ${String(number)}`
          }
          aria-busy={pending}
          disabled={disabled || pending || leaving}
          onClick={onMarkUp}
          style={styles.button}
        >
          <html.img src={uri} alt={`Attached photo ${String(number)}`} style={styles.image} />
        </html.button>
        {pending ? (
          <View
            pointerEvents="none"
            style={[frame.preparing, { backgroundColor: theme.mediaControl }]}
          >
            <Loader size={iconSizes.status} color={theme.inkOnSolid} />
          </View>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            pending ? `Cancel photo ${String(number)}` : `Remove photo ${String(number)}`
          }
          disabled={disabled || leaving}
          hitSlop={REMOVE_SLOP}
          onPress={onRemove}
          style={({ pressed }) => [
            frame.remove,
            {
              backgroundColor: theme.mediaControl,
              boxShadow: `0 0 0 ${String(REMOVE.ring)}px ${theme.groupedCard}`,
              opacity: pressed ? 0.72 : 1,
            },
          ]}
        >
          <SymbolView name="xmark" size={REMOVE.mark} weight="bold" tintColor={theme.inkOnSolid} />
        </Pressable>
      </View>
    </Animated.View>
  );
}

const frame = StyleSheet.create({
  thumb: { height: STRIP.thumb },
  fill: { width: "100%", height: "100%" },
  hidden: { opacity: 0 },
  preparing: {
    ...StyleSheet.absoluteFill,
    borderRadius: STRIP.radius,
    opacity: PREPARING_OPACITY,
    alignItems: "center",
    justifyContent: "center",
  },
  remove: {
    position: "absolute",
    top: REMOVE.offset,
    end: REMOVE.offset,
    width: REMOVE.size,
    height: REMOVE.size,
    borderRadius: radii.capsule,
    alignItems: "center",
    justifyContent: "center",
  },
});

const styles = css.create({
  button: {
    width: "100%",
    height: "100%",
    borderWidth: 0,
    padding: 0,
    backgroundColor: "transparent",
  },
  image: { width: "100%", height: "100%", borderRadius: STRIP.radius, objectFit: "cover" },
});
