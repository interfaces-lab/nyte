import Svg, { Path } from "react-native-svg";
import { useTheme } from "../ui/theme.ts";

const MONO_MOONS = [
  "M337.582 469.626A134.447 134.447 0 1 1 449.341 357.866A83.093 83.093 0 1 0 337.582 469.626Z",
  "M501.965 327.015A171.019 171.019 0 1 1 644.125 469.176A105.696 105.696 0 1 0 501.965 327.015Z",
  "M644.125 554.824A171.019 171.019 0 1 1 501.965 696.985A105.696 105.696 0 1 0 644.125 554.824Z",
  "M449.341 666.134A134.447 134.447 0 1 1 337.582 554.374A83.093 83.093 0 1 0 449.341 666.134Z",
] as const;

const MONO_VIEWBOX = "129.244 129.244 765.513 765.513";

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
