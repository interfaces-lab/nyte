import { StyleSheet, View } from "react-native";
import { sizes, useTheme } from "./theme.ts";

/** The native gradient follows the composer's bounds as the input grows. */
export function BottomFade({ docked = false }: { docked?: boolean }) {
  const { paper } = useTheme();
  const backgroundImage = `linear-gradient(180deg, ${paper}00 0%, ${paper}0A 14%, ${paper}38 30%, ${paper}8F 46%, ${paper}D9 65%, ${paper}FA 84%, ${paper} 96%)`;

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.edge, docked ? styles.docked : styles.list, { backgroundImage }]}
    />
  );
}

const styles = StyleSheet.create({
  edge: { position: "absolute", left: 0, right: 0, bottom: 0 },
  docked: { top: -sizes.target },
  list: { height: sizes.target },
});
