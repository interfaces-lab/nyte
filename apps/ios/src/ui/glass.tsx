import type { ReactNode } from "react";
import { StyleSheet } from "react-native";
import { GlassView } from "expo-glass-effect";
import { radii, sizes, useForcedScheme } from "./theme.ts";

/**
 * The composer capsule's glass: a custom glass shape around React Native content and gestures.
 * Anything else that floats uses `GlassButton`; nothing in the content layer is glass. The glass
 * clips itself, so neither it nor its parents may clip, or the rim and the press bulge are cut.
 */
export function GlassSurface({
  interactive = false,
  children,
}: {
  interactive?: boolean;
  children: ReactNode;
}) {
  const forcedScheme = useForcedScheme();

  return (
    <GlassView
      glassEffectStyle="regular"
      isInteractive={interactive}
      colorScheme={forcedScheme ?? "auto"}
      style={surface.capsule}
    >
      {children}
    </GlassView>
  );
}

const surface = StyleSheet.create({
  capsule: {
    minHeight: sizes.target,
    minWidth: sizes.target,
    borderRadius: radii.group,
    borderCurve: "continuous",
    justifyContent: "center",
  },
});
