import { useWindowDimensions } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { SymbolView } from "expo-symbols";
import { runStateSymbols, runStateTones } from "./run-state.ts";
import type { RunState } from "./run-state.ts";
import { iconSizes, useTheme } from "./theme.ts";

const MAX_GLYPH_SCALE = 1.35;

const STALE_OPACITY = 0.6;

const WORKING_ANIMATION = {
  repeating: true,
  variableAnimationSpec: { iterative: true, nonReversing: true, dimInactiveLayers: true },
} as const;

/**
 * A run state's mark, sized with Dynamic Type. Only working moves, and not under Reduce Motion.
 * It is decoration: the row beside it says the state in words.
 */
export function StatusGlyph({
  status,
  size = "row",
}: {
  status: RunState;
  size?: "chip" | "status" | "activity" | "row";
}) {
  const theme = useTheme();
  const still = useReducedMotion();
  const scale = Math.min(useWindowDimensions().fontScale, MAX_GLYPH_SCALE);
  const animated = status === "working" && !still;

  return (
    <SymbolView
      name={runStateSymbols[status]}
      size={Math.round(iconSizes[size] * Math.max(scale, 1))}
      tintColor={theme[runStateTones[status]]}
      weight="semibold"
      animationSpec={animated ? WORKING_ANIMATION : undefined}
      style={status === "stale" ? { opacity: STALE_OPACITY } : undefined}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}
