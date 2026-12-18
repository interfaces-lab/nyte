import { platformColors } from "./platform-colors.ts";

/** NDS colour roles as hex, by colour scheme, for React Native. */
export const colors = platformColors;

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
