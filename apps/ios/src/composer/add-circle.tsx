import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { radii, useTheme } from "../ui/theme.ts";
import { ADD } from "./composer-geometry.ts";

/** The + drawn inside the capsule: a plain tinted circle, never glass. */
export function AddCircle({ children }: { children: ReactNode }) {
  const theme = useTheme();

  return <View style={[frame.circle, { backgroundColor: theme.translucentCard }]}>{children}</View>;
}

export function PlusGlyph({ muted }: { muted: boolean }) {
  const theme = useTheme();

  return (
    <SymbolView
      name="plus"
      size={ADD.glyph}
      weight="semibold"
      tintColor={muted ? theme.tertiaryLabel : theme.label}
    />
  );
}

const frame = StyleSheet.create({
  circle: {
    width: ADD.circle,
    height: ADD.circle,
    borderRadius: radii.capsule,
    alignItems: "center",
    justifyContent: "center",
  },
});
