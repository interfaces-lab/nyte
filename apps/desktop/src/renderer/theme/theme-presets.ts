import type { ThemeMode } from "./generate-theme.ts";

export interface ThemePreset {
  readonly id: string;
  readonly name: string;
  readonly colors: Readonly<
    Record<ThemeMode, { readonly base: string; readonly accent: string; readonly contrast: number }>
  >;
}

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

export type ThemePresetId = (typeof THEME_PRESETS)[number]["id"];

export const RETIRED_PRESET_IDS: readonly string[] = ["ink", "moss", "dusk", "ember"];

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
