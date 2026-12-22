import { platformRamps } from "@nyte-ai/ui/platform-ramps";
import {
  composite,
  contrastRatio,
  formatHex,
  oklchToRgb,
  parseHex,
  solveLightness,
  toGamut,
} from "./color.ts";
import type { Oklch } from "./color.ts";

/** The colour mode a theme is drawn for. */
export type ThemeMode = "light" | "dark";

/** What one mode's theme is generated from. */
export interface ThemeInputs {
  /** The window's background colour as a hex. */
  readonly base: string;
  /** The accent colour as a hex. The caller resolves "system" to the system accent first. */
  readonly accent: string;
  /** How far text and fills stand apart from the base, 0 to 100. The default is 30. */
  readonly contrast: number;
}

/** The steps of a colour ramp, from 0 at the light end to 150 at the dark end. */
export const STEPS = [
  0, 5, 10, 15, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 135, 140, 145, 150,
] as const;

/** One step of a colour ramp. */
export type Step = (typeof STEPS)[number];

/** The contrast Nyte's own themes use, and the default for a custom one. */
export const DEFAULT_CONTRAST = 30;

/** Nyte's own inputs for each mode. They render the built-in ramps exactly. */
export const NYTE_INPUTS: Readonly<Record<ThemeMode, ThemeInputs>> = {
  light: { base: "#ffffff", accent: "#3884d2", contrast: DEFAULT_CONTRAST },
  dark: { base: "#1b1b1b", accent: "#3884d2", contrast: DEFAULT_CONTRAST },
};

/**
 * How far a base may go before it is toned down, so the window still reads as glass. `chroma` caps
 * its colourfulness, `darkMax` caps a dark base's lightness and `lightMin` floors a light base's.
 */
export const BASE_LIMITS = { chroma: 0.03, darkMax: 0.34, lightMin: 0.86 } as const;

/** A hue laid over every base, as strong as `strength`, 0 to 100. 0 leaves the base as it is. */
export interface Tint {
  /** The OKLCH hue in degrees. */
  readonly hue: number;
  /** How far the base moves toward the hue, 0 to 100. */
  readonly strength: number;
}

const TINT_LIGHTNESS_FLOOR = 0.94;

/**
 * Moves `hex` toward `tint`'s hue at the most chroma a base may carry. At full strength the base
 * takes the hue outright; in between its own colour fades into the tint. A base too light to hold
 * that chroma darkens until it does, down to {@link TINT_LIGHTNESS_FLOOR}.
 */
export function tintBase(hex: string, tint: Tint): string {
  const base = parseHex(hex);

  if (base === undefined || tint.strength === 0) return hex;
  const t = tint.strength / 100;
  const from = (base.h * Math.PI) / 180;
  const to = (tint.hue * Math.PI) / 180;
  const a = base.c * Math.cos(from) * (1 - t) + BASE_LIMITS.chroma * Math.cos(to) * t;
  const b = base.c * Math.sin(from) * (1 - t) + BASE_LIMITS.chroma * Math.sin(to) * t;
  const degrees = (Math.atan2(b, a) * 180) / Math.PI;
  const wanted: Oklch = {
    l: base.l,
    c: Math.hypot(a, b),
    h: degrees < 0 ? degrees + 360 : degrees,
  };
  let l = base.l;

  while (l > TINT_LIGHTNESS_FLOOR && toGamut({ ...wanted, l }).c < wanted.c - 0.0005) {
    l = Math.max(TINT_LIGHTNESS_FLOOR, l - 0.005);
  }

  return formatHex(toGamut({ ...wanted, l }));
}

/** What was changed in a base to keep it within {@link BASE_LIMITS}. */
export type BaseAdjustment = "chroma" | "lightness";

/** A ramp step drawn as an ink colour laid over the base at some opacity. */
export interface TranslucentStep {
  /** The colour laid over the base. */
  readonly ink: Oklch;
  /** Its opacity, 0 to 1. */
  readonly alpha: number;
}

/** The four text colours, from the strongest to the faintest. */
export type TextLevel = "primary" | "secondary" | "tertiary" | "quaternary";

/** One mode's theme, as {@link generateTheme} builds it from {@link ThemeInputs}. */
export interface GeneratedTheme {
  /** The mode it is drawn for. */
  readonly mode: ThemeMode;
  /** The base after toning down. */
  readonly base: Oklch;
  /** What toning down changed in the base. Empty when the base was within {@link BASE_LIMITS}. */
  readonly adjusted: readonly BaseAdjustment[];
  /** The neutral ramp as solid colours. */
  readonly opaque: Readonly<Record<Step, Oklch>>;
  /** The neutral ramp as inks over the base. */
  readonly translucent: Readonly<Record<Step, TranslucentStep>>;
  /** The accent ramp as solid colours. */
  readonly accentOpaque: Readonly<Record<Step, Oklch>>;
  /** The accent ramp as inks over the base. */
  readonly accentTranslucent: Readonly<Record<Step, TranslucentStep>>;
  /** The focus ring colour, with at least {@link FOCUS_CONTRAST} against the base. */
  readonly focus: Oklch;
  /** Each text level as the roles draw it, with their lightness caps applied. */
  readonly text: Readonly<Record<TextLevel, Oklch>>;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const PIVOT = 30;

function inkCurve(contrast: number): number {
  const k = clamp(contrast, 15, 100);

  return (Math.min(k, PIVOT) + Math.max(k - PIVOT, 0) * 0.25) / PIVOT;
}

function textCurve(contrast: number): number {
  return (3 + (100 - clamp(contrast, 0, 100)) / 70) / 4;
}

function toned(mode: ThemeMode, raw: Oklch): { base: Oklch; adjusted: BaseAdjustment[] } {
  const adjusted: BaseAdjustment[] = [];
  let { l, c } = raw;

  if (c > BASE_LIMITS.chroma) {
    c = BASE_LIMITS.chroma;
    adjusted.push("chroma");
  }

  if (mode === "dark" && l > BASE_LIMITS.darkMax) {
    l = BASE_LIMITS.darkMax;
    adjusted.push("lightness");
  }

  if (mode === "light" && l < BASE_LIMITS.lightMin) {
    l = BASE_LIMITS.lightMin;
    adjusted.push("lightness");
  }

  return { base: toGamut({ l, c, h: raw.h }), adjusted };
}

/**
 * Parses the base hex for `mode` and tones it down to {@link BASE_LIMITS}. Returns the base the mode
 * draws with and what was changed. An unreadable hex falls back to Nyte's own base.
 */
export function toneBase(
  mode: ThemeMode,
  hex: string,
): { base: Oklch; adjusted: BaseAdjustment[] } {
  return toned(mode, parseHex(hex) ?? parseHex(NYTE_INPUTS[mode].base) ?? { l: 0, c: 0, h: 0 });
}

type Ramp = Readonly<Record<string, string>>;

const read = (ramp: Ramp, step: Step): Oklch =>
  parseHex((ramp[String(step)] ?? "").slice(0, 7)) ?? { l: 0, c: 0, h: 0 };

const readAlpha = (ramp: Ramp, step: Step): number => {
  const digits = (ramp[String(step)] ?? "").slice(7, 9);

  return digits === "" ? 1 : Number.parseInt(digits, 16) / 255;
};

const record = <T>(make: (step: Step) => T): Record<Step, T> => ({
  0: make(0),
  5: make(5),
  10: make(10),
  15: make(15),
  20: make(20),
  30: make(30),
  40: make(40),
  50: make(50),
  60: make(60),
  70: make(70),
  80: make(80),
  90: make(90),
  100: make(100),
  110: make(110),
  120: make(120),
  130: make(130),
  135: make(135),
  140: make(140),
  145: make(145),
  150: make(150),
});

const GRAY = record((step) => read(platformRamps.gray.opaque, step));

const BLUE = record((step) => read(platformRamps.blue.opaque, step));

const BASE_STEP: Readonly<Record<ThemeMode, Step>> = { light: 0, dark: 145 };

const TEXT_STAIRS: Readonly<
  Record<ThemeMode, Readonly<Record<TextLevel, readonly [Step, number]>>>
> = {
  light: {
    primary: [130, 0.3],
    secondary: [110, 0.43],
    tertiary: [90, 0.5],
    quaternary: [80, 0.6],
  },
  dark: {
    primary: [20, 0.94],
    secondary: [50, 0.78],
    tertiary: [70, 0.69],
    quaternary: [90, 0.57],
  },
};

function inkFor(mode: ThemeMode, base: Oklch): Oklch {
  return mode === "light"
    ? toGamut({ l: 0.16, c: base.c * 2, h: base.h })
    : toGamut({ l: 0.99, c: base.c * 0.5, h: base.h });
}

function solveAlpha(ink: Oklch, base: Oklch, target: Oklch): number {
  const towardInk = Math.sign(ink.l - base.l);

  if (Math.sign(target.l - base.l) !== towardInk || towardInk === 0) return 0;
  if ((composite(ink, 1, base).l - target.l) * towardInk <= 0) return 1;
  let low = 0;
  let high = 1;

  for (let step = 0; step < 30; step += 1) {
    const middle = (low + high) / 2;

    if ((composite(ink, middle, base).l - target.l) * towardInk < 0) low = middle;
    else high = middle;
  }

  return (low + high) / 2;
}

function solveContrast(ink: Oklch, base: Oklch, target: number): number {
  if (contrastRatio(composite(ink, 1, base), base) <= target) return 1;
  let low = 0;
  let high = 1;

  for (let step = 0; step < 30; step += 1) {
    const middle = (low + high) / 2;

    if (contrastRatio(composite(ink, middle, base), base) < target) low = middle;
    else high = middle;
  }

  return high;
}

function neutralRamp(
  mode: ThemeMode,
  base: Oklch,
  contrast: number,
): { opaque: Record<Step, Oklch>; translucent: Record<Step, TranslucentStep> } {
  const ink = inkFor(mode, base);
  const templateBase = GRAY[BASE_STEP[mode]];
  const spread = inkCurve(contrast);
  const scale = textCurve(contrast);
  const extreme = mode === "light" ? 0 : 1;

  const opaque = record((step): Oklch => {
    const template = GRAY[step];

    if (mode === "light" ? step >= 50 : step <= 90) {
      const target = contrastRatio(template, templateBase);
      const reached = composite(ink, solveContrast(ink, base, target), base);
      const l = extreme + (reached.l - extreme) * scale;
      const alpha = solveAlpha(ink, base, { ...base, l });

      return alpha >= 1 ? toGamut({ ...ink, l }) : composite(ink, alpha, base);
    }

    const target: Oklch = {
      ...base,
      l: clamp(base.l + (template.l - templateBase.l) * spread, 0, 1),
    };
    const alpha = solveAlpha(ink, base, target);

    return alpha === 0 ? toGamut(target) : composite(ink, alpha, base);
  });

  return {
    opaque,
    translucent: record((step) => ({ ink, alpha: solveAlpha(ink, base, opaque[step]) })),
  };
}

const WHITE: Oklch = { l: 1, c: 0, h: 0 };

/** The least contrast the always-white label on an accent fill keeps. */
export const ON_ACCENT_CONTRAST = 3.5;

const ACCENT_MIN_LIGHTNESS = 0.48;

function accentFill(hex: string): Oklch {
  const raw = toGamut(parseHex(hex) ?? BLUE[80]);
  const darkest = solveLightness(raw, WHITE, ON_ACCENT_CONTRAST, false).l;

  return toGamut({
    ...raw,
    l: clamp(raw.l, ACCENT_MIN_LIGHTNESS, Math.max(ACCENT_MIN_LIGHTNESS, darkest)),
  });
}

function accentRamp(
  mode: ThemeMode,
  hex: string,
): { opaque: Record<Step, Oklch>; translucent: Record<Step, TranslucentStep> } {
  const fill = accentFill(hex);
  const anchor = BLUE[80];
  const chroma = fill.c / anchor.c;
  const lightness = (l: number): number =>
    l >= anchor.l
      ? fill.l + ((l - anchor.l) / (BLUE[0].l - anchor.l)) * (BLUE[0].l - fill.l)
      : BLUE[150].l + ((l - BLUE[150].l) / (anchor.l - BLUE[150].l)) * (fill.l - BLUE[150].l);
  const translucentTemplate =
    mode === "light" ? platformRamps.blue.translucentLight : platformRamps.blue.translucentDark;

  return {
    opaque: record((step) => {
      const template = BLUE[step];

      return toGamut({ l: lightness(template.l), c: template.c * chroma, h: fill.h });
    }),
    translucent: record((step) => {
      const template = read(translucentTemplate, step);

      return {
        ink: toGamut({ l: template.l, c: template.c * chroma, h: fill.h }),
        alpha: readAlpha(translucentTemplate, step),
      };
    }),
  };
}

/** Focus rings and the accent fill must stand out from the base by at least this much. */
export const FOCUS_CONTRAST = 3;

const NYTE_FOCUS = "#2783de";

function focusColor(mode: ThemeMode, seed: Oklch, base: Oklch): Oklch {
  return contrastRatio(seed, base) >= FOCUS_CONTRAST
    ? seed
    : solveLightness(seed, base, FOCUS_CONTRAST, mode === "dark");
}

const sameColor = (a: string, b: string): boolean =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** Builds one mode's whole theme from its base, accent and contrast. */
export function generateTheme(mode: ThemeMode, inputs: ThemeInputs): GeneratedTheme {
  const { base, adjusted } = toneBase(mode, inputs.base);
  const neutral = neutralRamp(mode, base, inputs.contrast);
  const accent = accentRamp(mode, inputs.accent);
  const stairs = TEXT_STAIRS[mode];
  const stair = (level: TextLevel): Oklch => {
    const [step, held] = stairs[level];
    const color = neutral.opaque[step];

    return toGamut({
      ...color,
      l: mode === "light" ? Math.min(color.l, held) : Math.max(color.l, held),
    });
  };
  const text: Record<TextLevel, Oklch> = {
    primary: stair("primary"),
    secondary: stair("secondary"),
    tertiary: stair("tertiary"),
    quaternary: stair("quaternary"),
  };

  return {
    mode,
    base,
    adjusted,
    opaque: neutral.opaque,
    translucent: neutral.translucent,
    accentOpaque: accent.opaque,
    accentTranslucent: accent.translucent,
    focus: focusColor(
      mode,
      sameColor(inputs.accent, NYTE_INPUTS[mode].accent)
        ? (parseHex(NYTE_FOCUS) ?? accent.opaque[80])
        : accent.opaque[80],
      base,
    ),
    text,
  };
}

/** Each text level's WCAG contrast against the base. */
export function textContrast(theme: GeneratedTheme): Record<TextLevel, number> {
  return {
    primary: contrastRatio(theme.text.primary, theme.base),
    secondary: contrastRatio(theme.text.secondary, theme.base),
    tertiary: contrastRatio(theme.text.tertiary, theme.base),
    quaternary: contrastRatio(theme.text.quaternary, theme.base),
  };
}

/** Formats a translucent step as a CSS `rgb()` colour with alpha. */
export function translucentCss({ ink, alpha }: TranslucentStep): string {
  const [r, g, b] = oklchToRgb(ink).map((channel) => Math.round(channel * 255));

  return `rgb(${String(r)} ${String(g)} ${String(b)} / ${alpha.toFixed(4)})`;
}

/** Every variable the theme engine can write on the window's root. */
export const THEME_VARIABLES: readonly string[] = [
  ...STEPS.flatMap((step) => [
    `--nyte-theme-${String(step)}`,
    `--nyte-theme-translucent-${String(step)}`,
  ]),
  ...STEPS.flatMap((step) => [
    `--nyte-accent-${String(step)}`,
    `--nyte-accent-translucent-${String(step)}`,
  ]),
  "--nyte-accent-focus",
];

function neutralVariables(theme: GeneratedTheme): Record<string, string> {
  return Object.fromEntries(
    STEPS.flatMap((step) => [
      [`--nyte-theme-${String(step)}`, formatHex(theme.opaque[step])],
      [`--nyte-theme-translucent-${String(step)}`, translucentCss(theme.translucent[step])],
    ]),
  );
}

function accentVariables(theme: GeneratedTheme): Record<string, string> {
  return Object.fromEntries(
    STEPS.flatMap((step) => [
      [`--nyte-accent-${String(step)}`, formatHex(theme.accentOpaque[step])],
      [`--nyte-accent-translucent-${String(step)}`, translucentCss(theme.accentTranslucent[step])],
    ]),
  );
}

/**
 * The CSS variables the window's root needs on top of the built-in tokens to show `inputs` in
 * `mode`. Nyte's own inputs need none. A different base or contrast adds the neutral ramp, a
 * different accent adds the accent ramp, and either adds the focus colour.
 */
export function themeOverrides(mode: ThemeMode, inputs: ThemeInputs): Record<string, string> {
  const nyte = NYTE_INPUTS[mode];
  const neutral = !sameColor(inputs.base, nyte.base) || inputs.contrast !== nyte.contrast;
  const accent = !sameColor(inputs.accent, nyte.accent);

  if (!neutral && !accent) return {};
  const theme = generateTheme(mode, inputs);

  return {
    ...(neutral ? neutralVariables(theme) : {}),
    ...(accent ? accentVariables(theme) : {}),
    "--nyte-accent-focus": formatHex(theme.focus),
  };
}

/** The colours a small window preview of a theme needs, as the roles would draw them. */
export interface ThemeSwatches {
  /** The window chrome around the content, such as the sidebar. */
  readonly chrome: string;
  /** The content background. */
  readonly base: string;
  /** A fill on the chrome, such as a selected sidebar row. */
  readonly fill: string;
  /** A fainter fill on the chrome. */
  readonly fillMuted: string;
  /** Text on the base. */
  readonly text: string;
  /** Fainter text on the base. */
  readonly textMuted: string;
  /** The accent fill. */
  readonly accent: string;
}

const SURFACE_STEPS: Readonly<
  Record<ThemeMode, Readonly<Record<"chrome" | "base" | "fill" | "fillMuted", Step>>>
> = {
  light: { chrome: 20, base: 0, fill: 40, fillMuted: 20 },
  dark: { chrome: 150, base: 145, fill: 120, fillMuted: 130 },
};

const DARK_CHROME_SHADE = 0.92;

/** Picks the preview colours out of a generated theme as CSS colour strings. */
export function themeSwatches(theme: GeneratedTheme): ThemeSwatches {
  const steps = SURFACE_STEPS[theme.mode];
  const chrome = theme.opaque[steps.chrome];

  return {
    chrome: formatHex(
      theme.mode === "dark" ? { ...chrome, l: chrome.l * DARK_CHROME_SHADE } : chrome,
    ),
    base: formatHex(theme.opaque[steps.base]),
    fill: translucentCss(theme.translucent[steps.fill]),
    fillMuted: translucentCss(theme.translucent[steps.fillMuted]),
    text: formatHex(theme.text.tertiary),
    textMuted: formatHex(theme.text.quaternary),
    accent: formatHex(theme.accentOpaque[80]),
  };
}
