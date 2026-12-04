import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { iconSizes, useTheme } from "./theme.ts";
import type { IconSize, Tone } from "./theme.ts";

/** An SF Symbol drawn in one of the palette's text tones. */
export function Glyph({
  name,
  size = "row",
  tone = "secondaryLabel",
}: {
  name: SFSymbol;
  size?: IconSize;
  tone?: Tone;
}) {
  const theme = useTheme();

  return (
    <SymbolView name={name} size={iconSizes[size]} tintColor={theme[tone]} weight="semibold" />
  );
}
