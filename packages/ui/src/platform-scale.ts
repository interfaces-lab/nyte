/**
 * NDS spacing, in pixels on the web and points in React Native. A step's number times 4 is its
 * size, so `s2` is 8.
 */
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

/** NDS gaps between children, named by what they separate, as `gap` on the web. */
export const gap = {
  text: 2,
  icon: 6,
  toolbar: 2,
  controls: 8,
  stack: 6,
  section: 16,
} as const;

/** NDS paddings inside a box, a block and an inline part per box, as `inset` on the web. */
export const inset = {
  chipBlock: 2,
  chipInline: 6,
  rowBlock: 4,
  rowInline: 8,
  boxBlock: 6,
  boxInline: 8,
  cardBlock: 8,
  cardInline: 12,
} as const;

/** NDS corner radii, named as `radius` on the web. */
export const radius = {
  indicator: 4,
  control: 8,
  card: 12,
  surface: 16,
  pill: 9999,
} as const;

/** NDS icon sizes, named as `glyph` on the web. */
export const glyph = {
  "2xs": 10,
  xs: 12,
  sm: 14,
  md: 16,
  lg: 20,
} as const;

/** NDS avatar sizes, named as `avatar` on the web. */
export const avatar = {
  xs: 20,
  sm: 24,
  md: 28,
  lg: 36,
} as const;

/** The width of NDS's thin lines and borders. */
export const hairline = 1;

/** NDS type sizes: each step's font size, line height and letter spacing. */
export const text = {
  xs: { fontSize: 11, lineHeight: 14, letterSpacing: 0 },
  sm: { fontSize: 12, lineHeight: 16, letterSpacing: 0 },
  base: { fontSize: 13, lineHeight: 18, letterSpacing: 0 },
  prose: { fontSize: 13, lineHeight: 20, letterSpacing: 0 },
  lg: { fontSize: 15, lineHeight: 24, letterSpacing: -0.24 },
  xl: { fontSize: 19, lineHeight: 24, letterSpacing: -0.304 },
  "2xl": { fontSize: 24, lineHeight: 32, letterSpacing: -0.384 },
  "3xl": { fontSize: 28, lineHeight: 34, letterSpacing: -0.448 },
  code: { fontSize: 12, lineHeight: 18, letterSpacing: 0 },
} as const;

/** NDS font weights. */
export const weight = {
  regular: 400,
  medium: 500,
  semibold: 600,
} as const;

/** NDS durations in milliseconds and easing curves, named as `motion` on the web. */
export const motion = {
  durationInstant: 50,
  durationFast: 100,
  durationNormal: 150,
  durationSlow: 200,
  easeOut: "ease-out",
  easeOutQuint: "cubic-bezier(0.16, 1, 0.3, 1)",
  easeStandard: "cubic-bezier(0.4, 0, 0.2, 1)",
  easeInOutStrong: "cubic-bezier(0.77, 0, 0.175, 1)",
} as const;

/**
 * The smallest hit area and the smallest gap between two hit areas: `min` and `gap` for a mouse,
 * `minTouch` and `gapTouch` for touch.
 */
export const target = {
  min: 24,
  minTouch: 44,
  gap: 2,
  gapTouch: 8,
} as const;
