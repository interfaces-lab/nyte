import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  Easing,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { haptic } from "../ui/haptics.ts";
import { radii, space, useTheme } from "../ui/theme.ts";
import type { Theme } from "../ui/theme.ts";

const TRACK = { height: 56, dot: 4, thumb: { width: 3, height: 22, inset: 14 } } as const;

const CHIP = { dot: 3, bar: { width: 2.5, height: 13 } } as const;

const SETTLE = { duration: 220, easing: Easing.out(Easing.cubic) } as const;

const NOT_DRAGGING = -1;

/**
 * A capsule track cut into one segment per level, filled up to the chosen one, with a thumb at the
 * fill's end and a dot on every other level. A finger drags the fill, which snaps to the segment it ends in on release; a tap picks
 * the segment under it. `onPreview` names the level under the finger as it moves; `onChange` runs
 * once, on release. VoiceOver adjusts it a level at a time.
 */
export function EffortSlider({
  count,
  index,
  label,
  disabled = false,
  onPreview,
  onChange,
}: {
  count: number;
  index: number;
  /** What VoiceOver reads for the chosen level. */
  label: string;
  disabled?: boolean;
  onPreview: (index: number) => void;
  onChange: (index: number) => void;
}) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const dragX = useSharedValue(NOT_DRAGGING);
  const segment = width / Math.max(count, 1);

  const levelAt = (x: number) => {
    "worklet";

    return Math.min(Math.max(Math.ceil(x / segment) - 1, 0), count - 1);
  };

  const pan = usePanGesture({
    enabled: !disabled && width > 0 && count > 1,
    minDistance: 0,
    onActivate: (event) => {
      "worklet";

      dragX.set(event.x);
    },
    onUpdate: (event) => {
      "worklet";

      dragX.set(event.x);
    },
    onFinalize: () => {
      "worklet";

      const x = dragX.get();
      dragX.set(NOT_DRAGGING);

      if (x !== NOT_DRAGGING) scheduleOnRN(onChange, levelAt(x));
    },
  });

  useAnimatedReaction(
    () => (dragX.get() === NOT_DRAGGING ? NOT_DRAGGING : levelAt(dragX.get())),
    (level, before) => {
      if (level === NOT_DRAGGING || level === before) return;
      scheduleOnRN(onPreview, level);
      scheduleOnRN(haptic, "selection");
    },
  );

  const fill = useAnimatedStyle(() => {
    const x = dragX.get();
    const resting = (index + 1) * segment;
    const targetWidth = x !== NOT_DRAGGING ? Math.min(Math.max(x, segment), width) : resting;
    const shift = targetWidth - width;

    return {
      transform: [
        { translateX: x !== NOT_DRAGGING || reduced ? shift : withTiming(shift, SETTLE) },
      ],
    };
  });

  const step = (by: number) => {
    if (disabled) return;
    const next = Math.min(Math.max(index + by, 0), count - 1);

    if (next === index) return;
    haptic("selection");
    onChange(next);
  };

  return (
    <GestureDetector gesture={pan}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Effort"
        accessibilityState={{ disabled }}
        accessibilityValue={{ text: label }}
        accessibilityActions={disabled ? undefined : [{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(event) =>
          step(event.nativeEvent.actionName === "increment" ? 1 : -1)
        }
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={[track.frame, { backgroundColor: theme.buttonFill }]}
      >
        <Animated.View style={[track.fill, { width, backgroundColor: theme.strongAction }, fill]}>
          <View style={[track.thumb, { backgroundColor: theme.inkOnStrong }]} />
        </Animated.View>
        <View style={track.dots} pointerEvents="none">
          {Array.from({ length: count }, (_, stop) => (
            <View key={stop} style={track.slot}>
              {stop === index ? null : (
                <View
                  style={[
                    track.dot,
                    { backgroundColor: stop < index ? theme.trackMarkOnFill : theme.trackMark },
                  ]}
                />
              )}
            </View>
          ))}
        </View>
      </View>
    </GestureDetector>
  );
}

/** The level the chosen model's chip shows: a dot per level, a bar at the chosen one. */
export function EffortDots({ count, index }: { count: number; index: number }) {
  const theme = useTheme();

  return (
    <View style={dots.row} accessible={false}>
      {Array.from({ length: count }, (_, stop) => (
        <View
          key={stop}
          style={[
            stop === index ? dots.bar : dots.dot,
            { backgroundColor: chipMark(theme, stop, index) },
          ]}
        />
      ))}
    </View>
  );
}

function chipMark(theme: Theme, stop: number, index: number): string {
  if (stop === index) return theme.label;

  return stop < index ? theme.secondaryLabel : theme.trackMark;
}

const track = StyleSheet.create({
  frame: {
    height: TRACK.height,
    borderRadius: radii.capsule,
    borderCurve: "continuous",
    overflow: "hidden",
    justifyContent: "center",
  },
  fill: {
    position: "absolute",
    top: 0,
    bottom: 0,
    start: 0,
    borderRadius: radii.capsule,
    borderCurve: "continuous",
    justifyContent: "center",
    alignItems: "flex-end",
    paddingEnd: TRACK.thumb.inset,
  },
  thumb: {
    width: TRACK.thumb.width,
    height: TRACK.thumb.height,
    borderRadius: TRACK.thumb.width,
  },
  dots: { ...StyleSheet.absoluteFill, flexDirection: "row" },
  slot: { flex: 1, alignItems: "center", justifyContent: "center" },
  dot: { width: TRACK.dot, height: TRACK.dot, borderRadius: TRACK.dot / 2 },
});

const dots = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.tight },
  dot: { width: CHIP.dot, height: CHIP.dot, borderRadius: CHIP.dot / 2 },
  bar: { width: CHIP.bar.width, height: CHIP.bar.height, borderRadius: CHIP.bar.width / 2 },
});
