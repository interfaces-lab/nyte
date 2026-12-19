/**
 * A colour in OKLCH, the perceptual colour space the theme generator works in. The functions in
 * this module convert it to and from sRGB, fit it into what sRGB can show, measure WCAG contrast
 * and blend colours. The OKLab matrices are Björn Ottosson's (public domain), from
 * https://bottosson.github.io/posts/oklab/.
 */
export interface Oklch {
  /** Lightness, 0 for black to 1 for white. */
  readonly l: number;
  /** Chroma, how colourful it is. 0 is a grey. */
  readonly c: number;
  /** Hue in degrees, 0 to 360. */
  readonly h: number;
}

/** Gamma-encoded sRGB channels, 0 to 1. */
export type Rgb = readonly [r: number, g: number, b: number];

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const toLinear = (channel: number): number =>
  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;

const toGamma = (channel: number): number =>
  channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055;

function linearToOklch([r, g, b]: Rgb): Oklch {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const hue = (Math.atan2(bb, a) * 180) / Math.PI;

  return { l: lightness, c: Math.hypot(a, bb), h: hue < 0 ? hue + 360 : hue };
}

function oklchToLinear({ l, c, h }: Oklch): Rgb {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const lms = [
    (l + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    (l - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    (l - 0.0894841775 * a - 1.291485548 * b) ** 3,
  ] as const;

  return [
    4.0767416621 * lms[0] - 3.3077115913 * lms[1] + 0.2309699292 * lms[2],
    -1.2684380046 * lms[0] + 2.6097574011 * lms[1] - 0.3413193965 * lms[2],
    -0.0041960863 * lms[0] - 0.7034186147 * lms[1] + 1.707614701 * lms[2],
  ];
}

const GAMUT_EPSILON = 1e-4;

const inGamut = (linear: Rgb): boolean =>
  linear.every((channel) => channel >= -GAMUT_EPSILON && channel <= 1 + GAMUT_EPSILON);

/** Cuts the colour's chroma until sRGB can show it, keeping its lightness and hue. */
export function toGamut(color: Oklch): Oklch {
  const kept = { l: clamp(color.l, 0, 1), c: Math.max(0, color.c), h: color.h };

  if (inGamut(oklchToLinear(kept))) return kept;
  let low = 0;
  let high = kept.c;

  for (let step = 0; step < 24; step += 1) {
    const middle = (low + high) / 2;

    if (inGamut(oklchToLinear({ ...kept, c: middle }))) low = middle;
    else high = middle;
  }

  return { ...kept, c: low };
}

/** The colour as sRGB channels, with its chroma cut first so it fits the gamut. */
export function oklchToRgb(color: Oklch): Rgb {
  const [r, g, b] = oklchToLinear(toGamut(color));

  return [toGamma(clamp(r, 0, 1)), toGamma(clamp(g, 0, 1)), toGamma(clamp(b, 0, 1))];
}

/** The sRGB colour in OKLCH. */
export function rgbToOklch([r, g, b]: Rgb): Oklch {
  return linearToOklch([toLinear(r), toLinear(g), toLinear(b)]);
}

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/iu;

/** Parses `#rgb` or `#rrggbb`, with or without the `#`. Anything else gives `undefined`. */
export function parseHex(value: string): Oklch | undefined {
  const hex = normalizeHex(value);

  if (hex === undefined) return undefined;
  const number = Number.parseInt(hex.slice(1), 16);

  return rgbToOklch([
    ((number >> 16) & 255) / 255,
    ((number >> 8) & 255) / 255,
    (number & 255) / 255,
  ]);
}

/**
 * Writes a 3- or 6-digit hex, with or without `#`, as lowercase `#rrggbb`. Anything else gives
 * `undefined`.
 */
export function normalizeHex(value: string): string | undefined {
  const match = HEX.exec(value.trim());

  if (match === null) return undefined;
  const written = (match[1] ?? "").toLowerCase();

  return `#${written.length === 3 ? written.replaceAll(/./gu, "$&$&") : written}`;
}

const byte = (channel: number): string =>
  Math.round(clamp(channel, 0, 1) * 255)
    .toString(16)
    .padStart(2, "0");

/** Formats the colour as `#rrggbb`, or `#rrggbbaa` when `alpha` is below 1. */
export function formatHex(color: Oklch, alpha = 1): string {
  const [r, g, b] = oklchToRgb(color);
  const opaque = `#${byte(r)}${byte(g)}${byte(b)}`;

  return alpha >= 1 ? opaque : `${opaque}${byte(alpha)}`;
}

function relativeLuminance(color: Oklch): number {
  const [r, g, b] = oklchToRgb(color).map(toLinear);

  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

/** The WCAG 2 contrast ratio between two colours, from 1 (none) to 21 (black on white). */
export function contrastRatio(a: Oklch, b: Oklch): number {
  const one = relativeLuminance(a);
  const two = relativeLuminance(b);

  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

/**
 * The colour `ink` shows at `alpha` over an opaque `base`. It blends in gamma-encoded sRGB, as the
 * browser does.
 */
export function composite(ink: Oklch, alpha: number, base: Oklch): Oklch {
  const top = oklchToRgb(ink);
  const bottom = oklchToRgb(base);
  const mix = (index: 0 | 1 | 2): number =>
    bottom[index] + (top[index] - bottom[index]) * clamp(alpha, 0, 1);

  return rgbToOklch([mix(0), mix(1), mix(2)]);
}

/**
 * The straight-line distance between two colours in OKLab. About 0.02 is the smallest step the eye
 * notices.
 */
export function difference(a: Oklch, b: Oklch): number {
  const lab = (color: Oklch): readonly [number, number, number] => [
    color.l,
    color.c * Math.cos((color.h * Math.PI) / 180),
    color.c * Math.sin((color.h * Math.PI) / 180),
  ];
  const [l1, a1, b1] = lab(a);
  const [l2, a2, b2] = lab(b);

  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

/**
 * Moves `color` to the lightness at which it reaches `target` contrast against `background`,
 * keeping its chroma and hue. It searches above the background when `lighter` is true and below it
 * otherwise. When that side can't reach the target, it returns the lightest or darkest colour there.
 */
export function solveLightness(
  color: Oklch,
  background: Oklch,
  target: number,
  lighter: boolean,
): Oklch {
  const at = (l: number): Oklch => toGamut({ ...color, l });
  const meets = (l: number): boolean => contrastRatio(at(l), background) >= target;

  if (!meets(lighter ? 1 : 0)) return at(lighter ? 1 : 0);
  let low = lighter ? background.l : 0;
  let high = lighter ? 1 : background.l;

  for (let step = 0; step < 30; step += 1) {
    const middle = (low + high) / 2;

    if (meets(middle) === lighter) high = middle;
    else low = middle;
  }

  return at(lighter ? high : low);
}
