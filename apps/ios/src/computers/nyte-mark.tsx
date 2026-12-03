import { View } from "react-native";
import Svg, { Defs, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { appMark } from "../ui/theme.ts";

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

export function AppMark() {
  return (
    <View style={shadow} accessible={false}>
      <Svg
        width={appMark.size}
        height={appMark.size}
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
