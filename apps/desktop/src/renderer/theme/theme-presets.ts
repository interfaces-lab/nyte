import type { ThemeMode } from "./generate-theme.ts";

export interface ThemePreset {
  readonly id: string;
  readonly name: string;
  readonly colors: Readonly<Record<ThemeMode, { readonly base: string; readonly accent: string }>>;
}

/** The built-in themes: each is only a base and an accent per mode, at contrast 30. */
export const THEME_PRESETS = [
  {
    id: "nyte",
    name: "Nyte",
    colors: {
      light: { base: "#ffffff", accent: "#3884d2" },
      dark: { base: "#1b1b1b", accent: "#3884d2" },
    },
  },
  {
    id: "ink",
    name: "Ink",
    colors: {
      light: { base: "#f7f9fd", accent: "#3f6fd8" },
      dark: { base: "#161b26", accent: "#6b93f0" },
    },
  },
  {
    id: "moss",
    name: "Moss",
    colors: {
      light: { base: "#f7faf6", accent: "#2f8a4c" },
      dark: { base: "#151c16", accent: "#4fb36c" },
    },
  },
  {
    id: "dusk",
    name: "Dusk",
    colors: {
      light: { base: "#fbf7fc", accent: "#9547b8" },
      dark: { base: "#1d1622", accent: "#b77ed6" },
    },
  },
  {
    id: "ember",
    name: "Ember",
    colors: {
      light: { base: "#fcf8f4", accent: "#d2641f" },
      dark: { base: "#1e1712", accent: "#e88a4a" },
    },
  },
] as const satisfies readonly ThemePreset[];

export type ThemePresetId = (typeof THEME_PRESETS)[number]["id"];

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
