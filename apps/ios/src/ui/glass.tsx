import type { ReactNode } from "react";
import { StyleSheet } from "react-native";
import { GlassView } from "expo-glass-effect";
import { layout } from "./theme.ts";
import type { ColorScheme } from "./theme.ts";

export function GlassSurface({
  interactive = false,
  scheme,
  grow = false,
  children,
}: {
  interactive?: boolean;
  scheme?: ColorScheme;
  grow?: boolean;
  children: ReactNode;
}) {
  return (
    <GlassView
      glassEffectStyle="regular"
      isInteractive={interactive}
      colorScheme={scheme ?? "auto"}
      style={[surface.capsule, grow && surface.grow]}
    >
      {children}
    </GlassView>
  );
}

const surface = StyleSheet.create({
  capsule: {
    minHeight: layout.target,
    minWidth: layout.target,
    borderRadius: layout.target / 2,
    borderCurve: "continuous",
    overflow: "hidden",
    justifyContent: "center",
  },
  grow: { flexGrow: 1, flexShrink: 1, flexBasis: 0 },
});
