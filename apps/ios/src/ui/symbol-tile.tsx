import { StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { settingsTile, tileTints, useTheme } from "./theme.ts";
import type { TileTint } from "./theme.ts";

export function SymbolTile({ symbol, tile }: { symbol: SFSymbol; tile: TileTint }) {
  const theme = useTheme();

  return (
    <View
      style={[styles.tile, { backgroundColor: tileTints[tile] }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <SymbolView
        name={symbol}
        resizeMode="scaleAspectFit"
        tintColor={theme.inkOnSolid}
        weight="semibold"
        style={styles.glyph}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: settingsTile.size,
    height: settingsTile.size,
    borderRadius: settingsTile.radius,
    borderCurve: "continuous",
  },
  glyph: { width: settingsTile.glyph, height: settingsTile.glyph },
});
