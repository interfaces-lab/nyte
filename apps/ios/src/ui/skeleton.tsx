import { useEffect } from "react";
import { View } from "react-native";
import type { DimensionValue, StyleProp, ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { controls, list, radii, spacing, useTheme } from "./theme.ts";

const PULSE_LOW = 0.4;

const PULSE_HIGH = 0.85;

const PULSE_MS = 850;

function Skeleton({
  width,
  height,
  radius = radii.sm,
  style,
}: {
  width: DimensionValue;
  height: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const reduceMotion = useReducedMotion();
  const pulse = useSharedValue(reduceMotion ? 0.6 : PULSE_LOW);
  // oxlint-disable-next-line nyte-code/no-direct-effect -- Reanimated pulse loop, restarted per reduced-motion setting
  useEffect(() => {
    if (reduceMotion) return;
    pulse.set(
      withRepeat(
        withTiming(PULSE_HIGH, { duration: PULSE_MS, easing: Easing.inOut(Easing.ease) }),
        -1,
        true,
      ),
    );

    return () => cancelAnimation(pulse);
  }, [pulse, reduceMotion]);
  const animatedStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

  return (
    <Animated.View
      accessibilityElementsHidden
      style={[
        { width, height, borderRadius: radius, backgroundColor: theme.fill },
        animatedStyle,
        style,
      ]}
    />
  );
}

export function SessionRowsSkeleton({ rows = 5 }: { rows?: number }) {
  const theme = useTheme();

  return (
    <View style={[rowStyles.group, { backgroundColor: theme.surface }]}>
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={rowStyles.row}>
          <Skeleton width={list.glyph} height={list.glyph} radius={radii.pill} />
          <View
            style={[
              rowStyles.text,
              index < rows - 1 && {
                borderBottomWidth: controls.hairline,
                borderBottomColor: theme.separator,
              },
            ]}
          >
            <Skeleton width={`${62 - index * 6}%`} height={12} />
            <Skeleton width="42%" height={10} />
          </View>
        </View>
      ))}
    </View>
  );
}

const rowStyles = {
  group: {
    marginTop: spacing.xxl + spacing.sm,
    marginHorizontal: list.groupMargin,
    borderRadius: radii.group,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: list.leadingGap,
    paddingLeft: list.groupInset,
  },
  text: {
    flexGrow: 1,
    gap: spacing.sm,
    paddingVertical: list.groupRowBlock + spacing.xs,
    paddingRight: list.groupInset,
  },
} as const;

export function TranscriptSkeleton() {
  return (
    <View style={transcriptStyles.root}>
      <View style={transcriptStyles.bubbleWrap}>
        <Skeleton width="58%" height={46} radius={radii.bubble} />
      </View>
      <Skeleton width="82%" height={12} />
      <Skeleton width="74%" height={12} />
      <Skeleton width="45%" height={12} />
    </View>
  );
}

const transcriptStyles = {
  root: {
    flexDirection: "column",
    gap: spacing.md,
    padding: spacing.gutter,
    width: "100%",
  },
  bubbleWrap: {
    flexDirection: "row",
    justifyContent: "flex-end",
    paddingBlock: spacing.lg,
  },
} as const;
