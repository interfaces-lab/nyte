import Svg, { Path } from "react-native-svg";
import { iconSizes, useTheme } from "./theme.ts";

const PATHS = {
  tool: "M4 6L10 12L4 18M12 18H20",
  changes:
    "M5.5 7A2.5 2.5 0 1 1 5.5 2A2.5 2.5 0 1 1 5.5 7ZM5.5 17V7M5.5 22A2.5 2.5 0 1 1 5.5 17A2.5 2.5 0 1 1 5.5 22ZM18.5 9A2.5 2.5 0 1 1 18.5 4A2.5 2.5 0 1 1 18.5 9ZM18.5 9C18.5 16 5.5 11 5.5 17",
};

/** Unboxed marks for tool calls and the changed-files summary. The adjacent text names the action. */
export function ActivityIcon({ kind }: { kind: keyof typeof PATHS }) {
  const theme = useTheme();
  return (
    <Svg
      width={iconSizes.activity}
      height={iconSizes.activity}
      viewBox="0 0 24 24"
      accessible={false}
    >
      <Path
        d={PATHS[kind]}
        stroke={theme.secondaryLabel}
        strokeWidth={kind === "tool" ? 2.2 : 1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </Svg>
  );
}
