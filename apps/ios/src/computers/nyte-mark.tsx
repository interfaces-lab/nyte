import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";

const PLATE_MOONS = [
  { d: "M34.43 45.85A11.67 11.67 0 1 1 39.84 40.44A5.14 5.14 0 1 0 34.43 45.85Z", fill: "#AFC1EE" },
  { d: "M49.07 37.15A17.51 17.51 0 1 1 57.19 45.27A7.71 7.71 0 1 0 49.07 37.15Z", fill: "#E6EEFF" },
  { d: "M57.19 54.73A17.51 17.51 0 1 1 49.07 62.85A7.71 7.71 0 1 0 57.19 54.73Z", fill: "#E6EEFF" },
  { d: "M39.84 59.56A11.67 11.67 0 1 1 34.43 54.15A5.14 5.14 0 1 0 39.84 59.56Z", fill: "#AFC1EE" },
] as const;

export function NytePlate({ size, dimmed = false }: { size: number; dimmed?: boolean }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessible={false}>
      <Defs>
        <LinearGradient id="plate" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#232A44" />
          <Stop offset="1" stopColor="#0C1020" />
        </LinearGradient>
      </Defs>
      <Rect width="100" height="100" rx="27" fill="url(#plate)" />
      {PLATE_MOONS.map((moon) => (
        <Path key={moon.d} d={moon.d} fill={moon.fill} opacity={dimmed ? 0.55 : 1} />
      ))}
    </Svg>
  );
}
