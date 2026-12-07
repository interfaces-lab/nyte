import { View } from "react-native";
import Svg, { Defs, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { appMark, useTheme } from "../ui/theme.ts";

const MOONS = [
  {
    d: "M34.43 45.85A11.67 11.67 0 1 1 39.84 40.44A5.14 5.14 0 1 0 34.43 45.85Z",
    fill: appMark.moonFar,
  },
  {
    d: "M49.07 37.15A17.51 17.51 0 1 1 57.19 45.27A7.71 7.71 0 1 0 49.07 37.15Z",
    fill: appMark.moonNear,
  },
  {
    d: "M57.19 54.73A17.51 17.51 0 1 1 49.07 62.85A7.71 7.71 0 1 0 57.19 54.73Z",
    fill: appMark.moonNear,
  },
  {
    d: "M39.84 59.56A11.67 11.67 0 1 1 34.43 54.15A5.14 5.14 0 1 0 39.84 59.56Z",
    fill: appMark.moonFar,
  },
] as const;

const VIEWBOX = 100;

const GLYPH_OFFSET = (appMark.size - appMark.glyph) / 2;

const GLYPH_SCALE = appMark.glyph / VIEWBOX;

const MONO_MOONS = [
  "M337.582 469.626A134.447 134.447 0 1 1 449.341 357.866A83.093 83.093 0 1 0 337.582 469.626Z",
  "M501.965 327.015A171.019 171.019 0 1 1 644.125 469.176A105.696 105.696 0 1 0 501.965 327.015Z",
  "M644.125 554.824A171.019 171.019 0 1 1 501.965 696.985A105.696 105.696 0 1 0 644.125 554.824Z",
  "M449.341 666.134A134.447 134.447 0 1 1 337.582 554.374A83.093 83.093 0 1 0 449.341 666.134Z",
] as const;

const MONO_VIEWBOX = "129.244 129.244 765.513 765.513";

/** The app icon, `size` points square, on its plate: the welcome screen's. */
export function AppMark({ size = appMark.size }: { size?: number }) {
  const scale = size / appMark.size;

  return (
    <View
      style={[shadow, { width: size, height: size, borderRadius: appMark.radius * scale }]}
      accessible={false}
    >
      <Svg
        width={size}
        height={size}
        viewBox={`0 0 ${String(appMark.size)} ${String(appMark.size)}`}
      >
        <Defs>
          <LinearGradient id="plate" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={appMark.plateTop} />
            <Stop offset="1" stopColor={appMark.plateBottom} />
          </LinearGradient>
        </Defs>
        <Rect
          x={appMark.edge / 2}
          y={appMark.edge / 2}
          width={appMark.size - appMark.edge}
          height={appMark.size - appMark.edge}
          rx={appMark.radius - appMark.edge / 2}
          fill="url(#plate)"
          stroke={appMark.plateEdge}
          strokeWidth={appMark.edge}
        />
        <G
          transform={`translate(${String(GLYPH_OFFSET)} ${String(GLYPH_OFFSET)}) scale(${String(GLYPH_SCALE)})`}
        >
          {MOONS.map((moon) => (
            <Path key={moon.d} d={moon.d} fill={moon.fill} />
          ))}
        </G>
      </Svg>
    </View>
  );
}

const shadow = {
  width: appMark.size,
  height: appMark.size,
  borderRadius: appMark.radius,
  borderCurve: "continuous",
  backgroundColor: appMark.plateBottom,
  boxShadow: appMark.plateShadow,
} as const;

/** The Nyte mark in the label colour with no plate, `size` points square: Home's, over the greeting. */
export function NyteMark({ size, color }: { size: number; color?: string }) {
  const theme = useTheme();

  return (
    <Svg width={size} height={size} viewBox={MONO_VIEWBOX} accessible={false}>
      {MONO_MOONS.map((d) => (
        <Path key={d} d={d} fill={color ?? theme.label} />
      ))}
    </Svg>
  );
}
