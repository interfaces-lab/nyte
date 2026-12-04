import { useEffect } from "react";
import type { DimensionValue } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { useTheme } from "./theme.ts";

const PULSE_LOW = 0.4;

const PULSE_HIGH = 0.85;

const PULSE_STILL = 0.6;

const PULSE_MS = 850;

/** A pulsing placeholder for content that is loading. Under Reduce Motion it holds still. */
export function Skeleton({
  width,
  height,
  radius,
}: {
  width: DimensionValue;
  height: number;
  /** The corner radius; half the height, a capsule, by default. */
  radius?: number;
}) {
  const theme = useTheme();
  const corner = radius ?? height / 2;
  const reduceMotion = useReducedMotion();
  const pulse = useSharedValue(reduceMotion ? PULSE_STILL : PULSE_LOW);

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

  const animatedStyle = useAnimatedStyle(() => ({ opacity: pulse.get() }));

  return (
    <Animated.View
      accessibilityElementsHidden
      style={[
        { width, height, borderRadius: corner, backgroundColor: theme.translucentCard },
        animatedStyle,
      ]}
    />
  );
}
