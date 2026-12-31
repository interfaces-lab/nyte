import { useEffect, useEffectEvent, useState } from "react";
import { I18nManager, Pressable, StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { css, html } from "react-strict-dom";
import { Loader } from "../ui/loader.tsx";
import { crossfadeTiming } from "../ui/motion.ts";
import { useTheme, iconSizes, radii } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { CAPSULE, STRIP } from "./composer-geometry.ts";
import { draftStackOffset } from "./draft-stack-geometry.ts";

type Source =
  | {
      kind: "photo";
      pending: boolean;
      leaving: boolean;
      onMarkUp: () => void;
      onRemoved: () => void;
    }
  | { kind: "restored"; uploaded: boolean; name: string };

const RTL = I18nManager.isRTL;

const REMOVE = { size: 22, ring: 2, offset: -6, mark: 9 } as const;

const REMOVE_SLOP = { top: 6, right: 6, bottom: 4, left: 4 } as const;

const PREPARING_OPACITY = 0.55;

const ENTER = { damping: 16, stiffness: 140, mass: 0.7 } as const;

const COLLAPSE = { duration: 240, easing: Easing.inOut(Easing.cubic) } as const;

/** Keeps the same thumbnail mounted as a photo folds into the draft and back. */
export function StagedThumb({
  uri,
  index,
  hidden,
  source,
  disabled,
  onRemove,
  amount,
  stackHeight,
  depth,
  width,
}: {
  uri: string;
  index: number;
  hidden: boolean;
  source: Source;
  disabled: boolean;
  onRemove: () => void;
  amount: SharedValue<number>;
  stackHeight: number;
  depth: number;
  width: number;
}) {
  const pending = source.kind === "photo" && source.pending;
  const leaving = source.kind === "photo" && source.leaving;
  const position = useSharedValue({ x: 0, y: 0 });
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

  const notifyRemoved = useEffectEvent(() => {
    if (source.kind === "photo") source.onRemoved();
  });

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

  const move = useAnimatedStyle(() => {
    const fold = amount.get();
    const offset = draftStackOffset(
      position.get(),
      Math.min(depth, 2),
      stackHeight,
      STRIP.thumb,
      fold,
    );
    return {
      opacity: depth < 3 ? 1 : 1 - fold,
      transform: [
        { translateX: RTL ? -offset.x : offset.x },
        { translateY: offset.y },
        { scale: offset.scale },
        { rotate: `${String(offset.rotate)}deg` },
      ],
    };
  });
  const chrome = useAnimatedStyle(() => ({ opacity: Math.max(0, 1 - amount.get() * 3) }));
  const description = source.kind === "restored" ? source.name : `photo ${String(number)}`;
  const image = <html.img src={uri} alt={`Attached ${description}`} style={styles.image} />;

  return (
    <Animated.View
      style={[frame.thumb, style]}
      onLayout={({ nativeEvent: { layout } }) => {
        const x = RTL ? width - 2 * CAPSULE.inset - layout.x - layout.width : layout.x;
        position.set({ x, y: layout.y });
      }}
    >
      <Animated.View style={[frame.fill, move]}>
        <View style={[frame.fill, hidden && frame.hidden]}>
          {source.kind === "restored" ? (
            <View
              style={frame.fill}
              accessible
              accessibilityLabel={source.uploaded ? `${description}, uploaded` : description}
            >
              {image}
            </View>
          ) : (
            <html.button
              aria-label={
                pending ? `Preparing photo ${String(number)}` : `Mark up photo ${String(number)}`
              }
              aria-busy={pending}
              disabled={disabled || pending || leaving}
              onClick={source.onMarkUp}
              style={styles.button}
            >
              {image}
            </html.button>
          )}
          <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, chrome]}>
            {source.kind === "restored" && source.uploaded ? (
              <View
                pointerEvents="none"
                style={[frame.uploaded, { backgroundColor: theme.mediaControl }]}
              >
                <SymbolView
                  name="checkmark"
                  size={REMOVE.mark}
                  weight="bold"
                  tintColor={theme.inkOnSolid}
                />
              </View>
            ) : null}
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
              accessibilityLabel={pending ? `Cancel ${description}` : `Remove ${description}`}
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
              <SymbolView
                name="xmark"
                size={REMOVE.mark}
                weight="bold"
                tintColor={theme.inkOnSolid}
              />
            </Pressable>
          </Animated.View>
        </View>
      </Animated.View>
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
  uploaded: {
    position: "absolute",
    start: 2,
    bottom: 2,
    width: 18,
    height: 18,
    borderRadius: radii.capsule,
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
