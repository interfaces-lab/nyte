import { useId } from "react";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { litTile, litTints } from "./theme.ts";
import type { LitTint } from "./theme.ts";

/**
 * A rounded tile lit from above, as Icon Composer draws an icon: its fill runs light to deep, a rim
 * catches the light along the top and shades along the bottom, and the tile and its glyph each cast
 * a small drop. It is decoration; the row beside it names what it stands for.
 */
export function LitTile({
  tint,
  size = litTile.size,
  children,
}: {
  tint: LitTint;
  size?: number;
  children: ReactNode;
}) {
  const id = useId().replaceAll(/[^a-zA-Z0-9]/gu, "");
  const [top, middle, bottom] = litTints[tint];
  const radius = (litTile.radius * size) / litTile.size;

  return (
    <View
      style={[styles.tile, { width: size, height: size, borderRadius: radius }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={`${id}fill`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={top} />
            <Stop offset="0.55" stopColor={middle} />
            <Stop offset="1" stopColor={bottom} />
          </LinearGradient>
          <LinearGradient id={`${id}rim`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={litTile.rimLight} stopOpacity={litTile.rimLightOpacity} />
            <Stop offset="0.4" stopColor={litTile.rimLight} stopOpacity={0} />
            <Stop offset="0.7" stopColor={litTile.rimShade} stopOpacity={0} />
            <Stop offset="1" stopColor={litTile.rimShade} stopOpacity={litTile.rimShadeOpacity} />
          </LinearGradient>
        </Defs>
        <Rect width={size} height={size} rx={radius} fill={`url(#${id}fill)`} />
        <Rect
          x={0.5}
          y={0.5}
          width={size - 1}
          height={size - 1}
          rx={radius - 0.5}
          fill="none"
          stroke={`url(#${id}rim)`}
          strokeWidth={1}
        />
      </Svg>
      <View style={styles.glyph}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    shadowColor: litTile.drop,
    shadowOpacity: litTile.dropOpacity,
    shadowRadius: 1,
    shadowOffset: { width: 0, height: 1 },
  },
  glyph: {
    alignItems: "center",
    justifyContent: "center",
    shadowColor: litTile.glyphDrop,
    shadowOpacity: litTile.glyphDropOpacity,
    shadowRadius: 0.5,
    shadowOffset: { width: 0, height: 1 },
  },
});
