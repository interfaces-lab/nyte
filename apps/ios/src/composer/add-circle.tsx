import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { radii, useTheme } from "../ui/theme.ts";
import { ADD } from "./composer-geometry.ts";
import { useComposerContext } from "./composer-context.ts";

/** The + gains a quiet circle while composing. */
export function AddCircle({ children }: { children: ReactNode }) {
  const theme = useTheme();

  const filled = useComposerContext().expanded;

  return (
    <View style={[frame.circle, filled && { backgroundColor: theme.buttonFill }]}>{children}</View>
  );
}

export function PlusGlyph({ muted }: { muted: boolean }) {
  const theme = useTheme();

  return (
    <SymbolView
      name="plus"
      size={ADD.glyph}
      weight="regular"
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
