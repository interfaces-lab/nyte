import process from "node:process";

export type ThemeMode = "dark" | "light";

export type ThemeChoice = "auto" | ThemeMode;

export const THEME_CHOICES = ["auto", "dark", "light"] as const satisfies readonly ThemeChoice[];

export interface CliTheme {
  readonly mode: ThemeMode;
  readonly transparent: "transparent";
  readonly qrLight: string;
  readonly qrDark: string;
  readonly backdrop: string;
  readonly terminal: string;
  readonly background: string;
  readonly hover: string;
  readonly codeBackground: string;
  readonly foreground: string;
  readonly dim: string;
  readonly muted: string;
  readonly accent: string;
  readonly moon: string;
  readonly user: string;
  readonly thinking: string;
  readonly tool: string;
  readonly error: string;
  readonly warning: string;
  readonly ok: string;
  readonly running: string;
  readonly link: string;
  readonly path: string;
  readonly code: string;
  readonly number: string;
  readonly string: string;
  readonly type: string;
  readonly operator: string;
  readonly promptBorder: string;
  readonly selectionBackground: string;
  readonly selectionForeground: string;
  readonly userBackground: string;
  readonly pasteBackground: string;
  readonly pasteForeground: string;
  readonly scrollbarTrack: string;
  readonly scrollbarThumb: string;
  readonly diffAdded: string;
  readonly diffRemoved: string;
  readonly diffAddedBackground: string;
  readonly diffRemovedBackground: string;
  readonly diffAddedGutterBackground: string;
  readonly diffRemovedGutterBackground: string;
  readonly diffAddedEmphasis: string;
  readonly diffRemovedEmphasis: string;
}

const DARK_THEME: CliTheme = Object.freeze({
  mode: "dark",
  transparent: "transparent",
  qrLight: "#ffffff",
  qrDark: "#000000",
  backdrop: "#0a0a0a",
  terminal: "#171717",
  background: "#0a0a0a",
  hover: "#262626",
  codeBackground: "#171717",
  foreground: "#fafafa",
  dim: "#828282",
  muted: "#525252",
  accent: "#009fff",
  moon: "#c1d0f6",
  user: "#d4d4d4",
  thinking: "#9d6afb",
  tool: "#a3a3a3",
  error: "#ff2e3f",
  warning: "#ffca00",
  ok: "#07c480",
  running: "#08c0ef",
  link: "#009fff",
  path: "#ffa359",
  code: "#ff678d",
  number: "#68cdf2",
  string: "#5ecc71",
  type: "#d568ea",
  operator: "#08c0ef",
  promptBorder: "#2c2c2c",
  selectionBackground: "#19283c",
  selectionForeground: "#fafafa",
  userBackground: "#1d1d1d",
  pasteBackground: "#101010",
  pasteForeground: "#d4d4d4",
  scrollbarTrack: "#101010",
  scrollbarThumb: "#262626",
  diffAdded: "#5ecc71",
  diffRemoved: "#ff6762",
  diffAddedBackground: "#273628",
  diffRemovedBackground: "#402725",
  diffAddedGutterBackground: "#232e23",
  diffRemovedGutterBackground: "#362321",
  diffAddedEmphasis: "#325437",
  diffRemovedEmphasis: "#663431",
});

const LIGHT_THEME: CliTheme = Object.freeze({
  mode: "light",
  transparent: "transparent",
  qrLight: "#ffffff",
  qrDark: "#000000",
  backdrop: "#ffffff",
  terminal: "#f5f5f5",
  background: "#ffffff",
  hover: "#e5e5e5",
  codeBackground: "#f5f5f5",
  foreground: "#0a0a0a",
  dim: "#6f6f6f",
  muted: "#a3a3a3",
  accent: "#025a93",
  moon: "#232a44",
  user: "#404040",
  thinking: "#693acf",
  tool: "#525252",
  error: "#d32a35",
  warning: "#876a0e",
  ok: "#016641",
  running: "#0c6d88",
  link: "#025a93",
  path: "#aa580b",
  code: "#d12860",
  number: "#0c6d88",
  string: "#0e662a",
  type: "#a631be",
  operator: "#0c6d88",
  promptBorder: "#d4d4d4",
  selectionBackground: "#dfebff",
  selectionForeground: "#0a0a0a",
  userBackground: "#ededed",
  pasteBackground: "#e5e5e5",
  pasteForeground: "#404040",
  scrollbarTrack: "#f5f5f5",
  scrollbarThumb: "#d4d4d4",
  diffAdded: "#0d6629",
  diffRemoved: "#ce0427",
  diffAddedBackground: "#e0efe1",
  diffRemovedBackground: "#fce1dd",
  diffAddedGutterBackground: "#e5f1e6",
  diffRemovedGutterBackground: "#fbe6e3",
  diffAddedEmphasis: "#c0e8cb",
  diffRemovedEmphasis: "#fcc6c5",
});

function gray(hex: string): string {
  const linear = [1, 3, 5].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;

    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });

  const [red = 0, green = 0, blue = 0] = linear;
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;

  const level = luminance <= 0.0031308 ? 12.92 * luminance : 1.055 * luminance ** (1 / 2.4) - 0.055;

  const channel = Math.round(level * 255)
    .toString(16)
    .padStart(2, "0");

  return `#${channel}${channel}${channel}`;
}

function monochrome(theme: CliTheme): CliTheme {
  const colors = Object.entries(theme).filter(([, value]) => value.startsWith("#"));

  return Object.freeze({
    ...theme,
    ...Object.fromEntries(colors.map(([key, value]) => [key, gray(value)])),
  });
}

function variants(theme: CliTheme) {
  const plain = monochrome(theme);
  const through = (base: CliTheme) => Object.freeze({ ...base, backdrop: base.transparent });

  return {
    color: { solid: theme, seeThrough: through(theme) },
    plain: { solid: plain, seeThrough: through(plain) },
  } as const;
}

const THEMES = { dark: variants(DARK_THEME), light: variants(LIGHT_THEME) } as const;

function byName(raw: string | undefined): ThemeMode | undefined {
  const name = raw?.trim().toLowerCase();

  if (name === "dark" || name === "night") return "dark";

  if (name === "light" || name === "day") return "light";

  return undefined;
}

function byColorFgBg(raw: string | undefined): ThemeMode | undefined {
  const field = raw?.split(";").at(-1)?.trim();

  if (field === undefined || !/^\d+$/u.test(field)) return undefined;
  const background = Number(field);

  if (background <= 6 || background === 8) return "dark";

  return background <= 15 ? "light" : undefined;
}

/**
 * Picks the theme to paint with.
 *
 * With `"auto"`, the mode comes from what the terminal reported, then `NYTE_THEME`,
 * `LC_NYTE_THEME` and `COLORFGBG`, and falls back to dark. The theme leaves the terminal's own
 * background showing through when the mode matches the one the terminal reported.
 * `color: false` gives the same theme in shades of grey.
 */
export function themeFor(
  choice: ThemeChoice,
  reported: ThemeMode | null,
  color: boolean,
  env: NodeJS.ProcessEnv = process.env,
): CliTheme {
  const mode =
    choice === "auto"
      ? (reported ??
        byName(env["NYTE_THEME"]) ??
        byName(env["LC_NYTE_THEME"]) ??
        byColorFgBg(env["COLORFGBG"]) ??
        "dark")
      : choice;
  const forms = THEMES[mode][color ? "color" : "plain"];

  return mode === reported ? forms.seeThrough : forms.solid;
}
