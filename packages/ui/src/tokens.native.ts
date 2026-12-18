import { css } from "react-strict-dom";

import { platformColors } from "./platform-colors.ts";

const DARK = "@media (prefers-color-scheme: dark)";

const scheme = (light: string, dark: string) => ({ default: light, [DARK]: dark }) as const;

const roleSchemes = {
  contentPrimary: scheme("#2c2c2b", "#f0efed"),
  contentSecondary: scheme("#494846", "#bcbab6"),
  contentTertiary: scheme("#66635e", "#a19e99"),
  contentQuaternary: scheme("#83807b", "#7d7a75"),
  contentDisabled: scheme("#bcbab6", "#5f5e59"),
  contentAccent: scheme("#5f5e59", "#adaaa5"),
  contentOnInteractiveStrong: scheme("#ffffff", "#ffffff"),
  contentOnControl: scheme("#ffffff", "#ffffff"),
  strokePrimary: scheme("#5f5e59", "#8e8b86"),
  strokeSecondary: scheme("#1b150030", "#fffaf135"),
  strokeTertiary: scheme("#1b12001c", "#fffff022"),
  strokeQuaternary: scheme("#2b1c0012", "#fffff315"),
  strokeAccent: scheme("#8e8b86", "#8e8b86"),
  bgBase: scheme("#ffffff", "#1b1b1b"),
  bgChrome: scheme("#fbfbfa", "#191919"),
  bgMuted: scheme("#f9f8f7", "#202020"),
  bgElevated: scheme("#ffffff", "#202020"),
  bgMutedTranslucent: scheme("#40200008", "#ffffff08"),
  bgScrim: scheme("#00000066", "#00000099"),
  bgScrimTranslucent: scheme("#1b150030", "#fffceb4e"),
  bgInteractiveStrong: scheme("#2c2c2b", "#5f5e59"),
  fillPrimary: scheme("#1b150030", "#fffff022"),
  fillSecondary: scheme("#2b1c0012", "#fffff315"),
  fillTertiary: scheme("#3b14000d", "#ffffff0f"),
  bgControl: scheme("#8e8b86", "#5f5e59"),
  bgControlHover: scheme("#84817d", "#666560"),
  bgControlPressed: scheme("#777470", "#6f6e69"),
  bgControlSelected: scheme("#2c2c2b", "#5f5e59"),
  bgControlSelectedHover: scheme("#282827", "#666560"),
  bgControlSelectedPressed: scheme("#232322", "#6f6e69"),
  chartSeries: scheme("#7d7a75", "#7d7a75"),
  buttonFill: scheme("#6b6864", "#6b6864"),
  buttonFillHover: scheme("#64615c", "#64615c"),
  buttonFillPressed: scheme("#5a5752", "#5a5752"),
  windowWash: scheme("#ffffff29", "#0000006b"),
  sidebarMaterial: scheme("#fbfbfa6b", "#1919195c"),
  surfaceMaterial: scheme("#ffffffd6", "#1b1b1bb8"),
  popupMaterial: scheme("#ffffff", "#202020"),
  scrollbarThumb: scheme("#a19e9980", "#7d7a7580"),
  conversationUserShellBg: scheme("#fbfbfa99", "#19191999"),
};

const tintSchemes = {
  grayContentAccent: scheme("#5f5e59", "#adaaa5"),
  grayContentSecondary: scheme("#494846", "#bcbab6"),
  grayFillTertiary: scheme("#3b14000d", "#ffffff0f"),
  brownContentAccent: scheme("#6d5340", "#cea07b"),
  brownContentSecondary: scheme("#584437", "#cfb8a8"),
  brownFillTertiary: scheme("#7722000f", "#ffab7718"),
  orangeContentAccent: scheme("#9c4212", "#ff7522"),
  orangeContentSecondary: scheme("#7c3410", "#f0ac90"),
  orangeFillTertiary: scheme("#ff1c0017", "#ff5b001a"),
  yellowContentAccent: scheme("#955a14", "#f79000"),
  yellowContentSecondary: scheme("#714410", "#ffb95d"),
  yellowFillTertiary: scheme("#ff900019", "#ffc94b16"),
  greenContentAccent: scheme("#116d3e", "#0bcb74"),
  greenContentSecondary: scheme("#065830", "#9acca9"),
  greenFillTertiary: scheme("#006a0410", "#00ff8114"),
  blueContentAccent: scheme("#3c5f85", "#63afff"),
  blueContentSecondary: scheme("#2b4a6d", "#a0c0e4"),
  blueFillTertiary: scheme("#197cd613", "#4a9cf11e"),
  purpleContentAccent: scheme("#5f4996", "#b784ff"),
  purpleContentSecondary: scheme("#4e3684", "#beb2eb"),
  purpleFillTertiary: scheme("#7000fc0f", "#b658ff1c"),
  pinkContentAccent: scheme("#8f355d", "#ff4fb1"),
  pinkContentSecondary: scheme("#7b204b", "#eaa5bf"),
  pinkFillTertiary: scheme("#e5007110", "#ff00ab1d"),
  redContentAccent: scheme("#a63536", "#ff535a"),
  redContentSecondary: scheme("#7c2527", "#f0a5a0"),
  redFillTertiary: scheme("#ff000010", "#ff1e411d"),
  tealContentAccent: scheme("#006a5c", "#20c5af"),
  tealContentSecondary: scheme("#00554a", "#8ecec1"),
  tealFillTertiary: scheme("#00a89017", "#00e6c618"),
};

const shadowSchemes = {
  sm: scheme(
    "0 1px 1px -1px #00000014, 0 1px 2px #0000000a",
    "0 1px 1px -1px #00000040, 0 1px 2px #00000026",
  ),
  lg: scheme(
    "0 6px 18px #00000005, 0 3px 9px #0000000a, 0 1px 1px #0000000a",
    "0 6px 18px #0000001f, 0 3px 9px #0000001f, 0 1px 1px #0000001f",
  ),
};

/** NDS colour roles as hex, by colour scheme, for native props that can't read variables. */
export const colors = platformColors;

/** NDS colour roles as React Strict DOM variables that follow the colour scheme. */
export const role = css.defineVars(roleSchemes);

/** Each hue's accent ink, secondary ink and quiet fill, such as `greenContentAccent`, as variables. */
export const tint = css.defineVars(tintSchemes);

/** NDS's small and large drop shadows as variables that follow the colour scheme. */
export const shadow = css.defineVars(shadowSchemes);

const pin = (vars: object, values: Readonly<Record<string, { readonly [DARK]: string }>>) =>
  Object.entries(vars).map(([key, variable]: [string, unknown]) => [
    String(variable).slice("var(--".length, -1),
    values[key]?.[DARK],
  ]);

/**
 * `role`, `tint` and `shadow` held at their dark values, for a `contexts.ThemeProvider` that
 * draws its subtree dark whatever the system appearance.
 */
export const darkProperties: Readonly<Record<string, string>> = Object.fromEntries([
  ...pin(role, roleSchemes),
  ...pin(tint, tintSchemes),
  ...pin(shadow, shadowSchemes),
]);

/** NDS spacing in points, on the same 4-point steps as `space` on the web. */
export const space = {
  px: 1,
  s0_5: 2,
  s1: 4,
  s1_5: 6,
  s2: 8,
  s2_5: 10,
  s3: 12,
  s4: 16,
  s5: 20,
  s6: 24,
  s8: 32,
} as const;

/** NDS corner radii in points, named as `radius` on the web. */
export const radius = {
  indicator: 4,
  control: 8,
  card: 12,
  surface: 16,
  pill: 9999,
} as const;

/** NDS icon sizes in points, named as `glyph` on the web. */
export const glyph = {
  "2xs": 10,
  xs: 12,
  sm: 14,
  md: 16,
  lg: 20,
} as const;

/** NDS avatar sizes in points, named as `avatar` on the web. */
export const avatar = {
  xs: 20,
  sm: 24,
  md: 28,
  lg: 36,
} as const;

/** The width of NDS's thin lines and borders, in points. */
export const hairline = 1;

/** NDS type sizes in points: each step's font size, line height and letter spacing. */
export const text = {
  xs: { fontSize: 11, lineHeight: 14, letterSpacing: 0 },
  sm: { fontSize: 12, lineHeight: 16, letterSpacing: 0 },
  base: { fontSize: 13, lineHeight: 18, letterSpacing: 0 },
  lg: { fontSize: 15, lineHeight: 24, letterSpacing: -0.24 },
  xl: { fontSize: 19, lineHeight: 24, letterSpacing: -0.304 },
  "2xl": { fontSize: 24, lineHeight: 32, letterSpacing: -0.384 },
  "3xl": { fontSize: 28, lineHeight: 34, letterSpacing: -0.448 },
  code: { fontSize: 12, lineHeight: 18, letterSpacing: 0 },
} as const;
