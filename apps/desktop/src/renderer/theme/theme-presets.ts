import type { ThemeMode } from "./generate-theme.ts";

/** A built-in theme the Appearance settings offer. */
export interface ThemePreset {
  /** The id stored in settings. */
  readonly id: string;
  /** The name shown in the picker. */
  readonly name: string;
  /** The base, accent and contrast for each mode. */
  readonly colors: Readonly<
    Record<ThemeMode, { readonly base: string; readonly accent: string; readonly contrast: number }>
  >;
}

/**
 * The built-in themes, each a base, an accent and a contrast per mode, taken from the product it
 * is named after: Linear's own theme seeds, Geist's background and blue-700, claude.ai's ivory and
 * clay, and Vesper's editor theme, whose peach is deepened to carry the white label.
 */
export const THEME_PRESETS = [
  {
    id: "linear",
    name: "Linear",
    colors: {
      light: { base: "#f9f9fa", accent: "#6d78d5", contrast: 30 },
      dark: { base: "#121213", accent: "#5e6ad2", contrast: 27 },
    },
  },
  {
    id: "vercel",
    name: "Vercel",
    colors: {
      light: { base: "#ffffff", accent: "#0072f5", contrast: 30 },
      dark: { base: "#0a0a0a", accent: "#006efe", contrast: 30 },
    },
  },
  {
    id: "nyte",
    name: "Nyte",
    colors: {
      light: { base: "#ffffff", accent: "#3884d2", contrast: 30 },
      dark: { base: "#1b1b1b", accent: "#3884d2", contrast: 30 },
    },
  },
  {
    id: "claude",
    name: "Claude",
    colors: {
      light: { base: "#faf9f5", accent: "#c6613f", contrast: 30 },
      dark: { base: "#1f1e1d", accent: "#c6613f", contrast: 30 },
    },
  },
  {
    id: "vesper",
    name: "Vesper",
    colors: {
      light: { base: "#f5f4f2", accent: "#9c5319", contrast: 30 },
      dark: { base: "#101010", accent: "#bd7634", contrast: 30 },
    },
  },
] as const satisfies readonly ThemePreset[];

/** The id of one of the {@link THEME_PRESETS}. */
export type ThemePresetId = (typeof THEME_PRESETS)[number]["id"];

/**
 * Preset ids a stored palette may carry that the picker doesn't offer. Such a palette keeps its
 * colours as a custom theme.
 */
export const RETIRED_PRESET_IDS: readonly string[] = ["ink", "moss", "dusk", "ember"];

/** The accent colours offered beside System and a custom colour. */
export const ACCENT_COLORS = [
  { name: "Blue", color: "#3884d2" },
  { name: "Purple", color: "#8a64e3" },
  { name: "Pink", color: "#e0438f" },
  { name: "Red", color: "#e5383b" },
  { name: "Orange", color: "#f2711c" },
  { name: "Yellow", color: "#e2a400" },
  { name: "Green", color: "#179c5a" },
  { name: "Graphite", color: "#8e8b86" },
] as const;
