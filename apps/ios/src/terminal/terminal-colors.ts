import { colors } from "@nyte-ai/ui/native-tokens";
import { platformScopes } from "@nyte-ai/ui/platform-colors";
import { useColorScheme } from "react-native";
import type { ColorScheme } from "../ui/theme.ts";

const HUES = ["red", "green", "yellow", "blue", "pink", "teal"] as const;

function buildPalette(scheme: ColorScheme): readonly string[] {
  const { contentPrimary: ink, bgBase: page } = colors[scheme];
  const tint = platformScopes[scheme];
  const [black, white] = scheme === "dark" ? [page, ink] : [ink, page];

  return [
    ink,
    page,
    black,
    ...HUES.map((hue) => tint[hue].contentTertiary),
    white,
    tint.gray.contentSecondary,
    ...HUES.map((hue) => tint[hue].contentAccent),
    white,
  ];
}

export const terminalColors: Record<ColorScheme, readonly string[]> = {
  light: buildPalette("light"),
  dark: buildPalette("dark"),
};

export function useTerminalColors(): readonly string[] {
  return terminalColors[useColorScheme() === "dark" ? "dark" : "light"];
}
