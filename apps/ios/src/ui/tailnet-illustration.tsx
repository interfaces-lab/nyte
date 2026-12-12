import Svg, { Circle, G, Path } from "react-native-svg";
import { useTheme } from "./theme.ts";

const SHACKLE = "M96 59V44C96 20 111 8 128 14Q151 22 151 49V58";

/** An open lock marks the step where this device needs permission to join the tailnet. */
export function TailnetIllustration() {
  const theme = useTheme();
  return (
    <Svg width={216} height={144} viewBox="0 0 240 160" accessible={false}>
      <G
        stroke={theme.secondaryLabel}
        strokeLinejoin="round"
        strokeLinecap="round"
        strokeWidth={1.5}
        fill={theme.paper}
      >
        <Path d="M68 64L113 41L180 74V118Q180 122 176 124L135 145L68 112Z" />
        <Path d="M67 65L135 99V145L70 113Q67 111 67 108Z" fill={theme.elevated} />
        <Path d="M67 65L112 42L180 75L135 99Z" fill={theme.opaqueCard} />
        <Path d="M67 72L135 106L180 82" strokeWidth={1.1} opacity={0.65} fill="none" />
        <Path d="M133 83Q143 77 155 83Q145 90 133 83Z M86 61Q96 55 106 61Q96 67 86 61Z" />
        <Path d={SHACKLE} stroke={theme.link} strokeWidth={12} fill="none" />
        <Path d={SHACKLE} stroke={theme.bannerSurface} strokeWidth={8} fill="none" />
        <Path
          d="M163 45L169 36M168 54L180 51M165 63L174 68"
          stroke={theme.link}
          strokeWidth={1.8}
        />
        <Path
          d="M146 58Q151 55 156 58Q151 64 146 58Z"
          stroke={theme.link}
          fill={theme.bannerSurface}
        />
      </G>
      <G transform="matrix(1 .5 0 1 90 90)">
        {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
          <Circle
            key={i}
            cx={(i % 3) * 11}
            cy={Math.floor(i / 3) * 11}
            r={3.85}
            fill={theme.label}
            opacity={(i >= 3 && i <= 5) || i === 7 ? 0.9 : 0.28}
          />
        ))}
      </G>
    </Svg>
  );
}
