import { useRef, useState } from "react";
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
import { sentImage } from "../media/staged-photos.ts";
import type { StagedPhoto } from "../media/staged-photos.ts";
import { crossfadeTiming } from "../ui/motion.ts";
import { useTheme, sizes, radii } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { STRIP } from "./composer-geometry.ts";

const REMOVE = { size: 22, ring: 2, offset: -6, mark: 9 } as const;

const REMOVE_SLOP = (sizes.target - REMOVE.size) / 2;

const ENTER = { damping: 16, stiffness: 140, mass: 0.7 } as const;

const COLLAPSE = { duration: 240, easing: Easing.inOut(Easing.cubic) } as const;

/**
 * A staged photo in the capsule's strip. It springs in, or appears at once under a photo flying
 * into its slot, and folds away when removed. Tapping it opens markup.
 */
export function StagedThumb({
  photo,
  index,
  hidden,
  disabled,
  onMarkUp,
  onRemove,
}: {
  photo: StagedPhoto;
  index: number;
  /** Whether a flying copy covers it, which also skips its entrance. */
  hidden: boolean;
  disabled: boolean;
  onMarkUp: () => void;
  onRemove: () => void;
}) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const coveredOnArrival = useState(hidden)[0];
  const enter = useSharedValue(coveredOnArrival ? 1 : 0);
  const collapse = useSharedValue(1);
  const removing = useRef(false);
  const number = index + 1;

  useMountEffect(() => {
    if (coveredOnArrival) return;
    enter.set(reduced ? withTiming(1, crossfadeTiming) : withSpring(1, ENTER));
  });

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

  const remove = () => {
    if (removing.current) return;
    removing.current = true;
    const removed = (finished?: boolean) => {
      "worklet";

      if (finished === true) scheduleOnRN(onRemove);
    };

    collapse.set(withTiming(0, reduced ? crossfadeTiming : COLLAPSE, removed));
  };

  return (
    <Animated.View style={[frame.thumb, style]}>
      <View style={[frame.fill, hidden && frame.hidden]}>
        <html.button
          aria-label={`Mark up photo ${String(number)}`}
          disabled={disabled}
          onClick={onMarkUp}
          style={styles.button}
        >
          <html.img
            src={sentImage(photo).uri}
            alt={`Attached photo ${String(number)}`}
            style={styles.image}
          />
        </html.button>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Remove photo ${String(number)}`}
          disabled={disabled}
          hitSlop={REMOVE_SLOP}
          onPress={remove}
          style={[
            frame.remove,
            {
              backgroundColor: theme.mediaControl,
              boxShadow: `0 0 0 ${String(REMOVE.ring)}px ${theme.groupedCard}`,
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
