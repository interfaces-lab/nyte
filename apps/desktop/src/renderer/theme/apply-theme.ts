import { THEME_VARIABLES, themeOverrides } from "./generate-theme.ts";
import type { ThemeInputs, ThemeMode } from "./generate-theme.ts";

let applied: { readonly key: string; readonly overrides: Readonly<Record<string, string>> } = {
  key: "",
  overrides: {},
};

/**
 * Writes the ramp `inputs` generate for `mode` on the window's root, or clears it for Nyte's own
 * inputs, which the built-in tokens already draw.
 */
export function applyGeneratedTheme(mode: ThemeMode, inputs: ThemeInputs): void {
  const key = JSON.stringify([mode, inputs.base, inputs.accent, inputs.contrast]);

  if (key !== applied.key) applied = { key, overrides: themeOverrides(mode, inputs) };
  const style = document.documentElement.style;

  for (const name of THEME_VARIABLES) style.setProperty(name, applied.overrides[name] ?? "");
}
