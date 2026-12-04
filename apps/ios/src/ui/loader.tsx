import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Path } from "react-native-svg";
import { useMountEffect } from "./use-mount-effect.ts";

const TURN_MS = 800;

/** The desktop's arc: anything loading that isn't AI work. */
export function Loader({ size, color }: { size: number; color: string }) {
  const reduced = useReducedMotion();
  const turn = useSharedValue(0);

  useMountEffect(() => {
    if (reduced) return;

    turn.set(withRepeat(withTiming(360, { duration: TURN_MS, easing: Easing.linear }), -1));
  });

  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${String(turn.get())}deg` }] }));

  return (
    <Animated.View
      style={[{ width: size, height: size }, spin]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        stroke={color}
        strokeWidth={1.5}
      >
        <Circle cx={8} cy={8} r={6.25} opacity={0.25} />
        <Path d="M8 1.75a6.25 6.25 0 0 1 6.25 6.25" strokeLinecap="round" />
      </Svg>
    </Animated.View>
  );
}
