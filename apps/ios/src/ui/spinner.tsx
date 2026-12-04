import Animated, {
  Easing,
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import {
  SPINNER_DISC,
  SPINNER_EARTHSHINE,
  SPINNER_FRAME_COUNT,
  SPINNER_FRAME_MS,
  SPINNER_LIT_FRAMES,
  SPINNER_LOOP_MS,
  SPINNER_SIZE,
  SPINNER_STILL_FRAME,
} from "@nyte-ai/ui/spinner-frames";
import { useMountEffect } from "./use-mount-effect.ts";

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * The desktop's moon: AI is working (a chat, turn, subagent or tool call). Every instance shares
 * one phase. A `still` moon stops on one frame, as under Reduce Motion.
 */
export function Spinner({
  size,
  color,
  still = false,
}: {
  size: number;
  color: string;
  still?: boolean;
}) {
  const frozen = useReducedMotion() || still;
  const phase = useSharedValue(0);
  const start = useSharedValue(0);

  useMountEffect(() => {
    if (frozen) return;

    start.set(Math.floor((Date.now() % SPINNER_LOOP_MS) / SPINNER_FRAME_MS));
    phase.set(
      withRepeat(
        withTiming(SPINNER_FRAME_COUNT, { duration: SPINNER_LOOP_MS, easing: Easing.linear }),
        -1,
      ),
    );
  });

  const lit = useAnimatedProps(() => ({
    d: SPINNER_LIT_FRAMES[
      frozen ? SPINNER_STILL_FRAME : (start.get() + Math.floor(phase.get())) % SPINNER_FRAME_COUNT
    ],
  }));

  return (
    <Svg
      width={size}
      height={size}
      viewBox={`0 0 ${String(SPINNER_SIZE)} ${String(SPINNER_SIZE)}`}
      fill={color}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Path d={SPINNER_DISC} opacity={SPINNER_EARTHSHINE} />
      <AnimatedPath animatedProps={lit} />
    </Svg>
  );
}
