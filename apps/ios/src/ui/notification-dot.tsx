import { StyleSheet, View } from "react-native";
import { statusDot, useTheme } from "./theme.ts";

export function NotificationDot({ ring, symbol }: { ring?: string; symbol?: boolean }) {
  const theme = useTheme();

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.dot,
        symbol && styles.symbol,
        { backgroundColor: theme.link, borderColor: ring ?? theme.paper },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  dot: {
    position: "absolute",
    top: -statusDot.overhang,
    end: -statusDot.overhang,
    width: statusDot.size,
    height: statusDot.size,
    borderRadius: statusDot.size / 2,
    borderWidth: statusDot.ring,
  },
  symbol: { top: 0 },
});
