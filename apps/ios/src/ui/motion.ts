import { ReduceMotion } from "react-native-reanimated";

/**
 * A fade that still runs under Reduce Motion, where it stands in for movement. Reanimated ends
 * every other animation at once there.
 */
export const crossfadeTiming = { duration: 200, reduceMotion: ReduceMotion.Never } as const;
