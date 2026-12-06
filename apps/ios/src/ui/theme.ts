import { createContext, use } from "react";
import { PlatformColor, useColorScheme } from "react-native";
import { css } from "react-strict-dom";

const light = {
  paper: "#FCFCFC",
  groupedSheet: "#F2F2F7",
  groupedCard: "#FFFFFF",
  elevated: "#FFFFFF",
  opaqueCard: "#F2F2F2",
  translucentCard: "#1010000B",
  label: "#000000",
  secondaryLabel: "#6B6B70",
  tertiaryLabel: "#3C3C434D",
  inkOnSolid: "#FFFFFF",
  link: "#0C64C1",
  errorInk: "#CE2C31",
  successInk: "#007041",
  warningInk: "#9A5B00",
  needsYou: "#C4410B",
  divider: "#14141414",
  humanBubble: "#0B0B0B",
  strongAction: "#0B0B0B",
  inkOnStrong: "#FFFFFF",
  selectedAccent: "#006CEB",
  mergeAction: "#AF52DE",
  buttonFill: "#F2F2F2",
  mediaControl: "#3A3A3C",
  addedLine: "#0070411A",
  removedLine: "#CE2C311A",
  hunkHeader: "#0C64C114",
  elevatedShadow: "0 0 0 0.5px #14141414, 0 8px 28px #0000001F",
};

/** The palette's roles. Each names one colour per appearance; no two roles share both. */
export type Theme = Record<keyof typeof light, string>;

const dark: Theme = {
  paper: "#141414",
  groupedSheet: "#1C1C1E",
  groupedCard: "#2C2C2E",
  elevated: "#1C1C1E",
  opaqueCard: "#202020",
  translucentCard: "#F7EAEA0E",
  label: "#FFFFFF",
  secondaryLabel: "#EBEBF599",
  tertiaryLabel: "#EBEBF54D",
  inkOnSolid: "#FFFFFF",
  link: "#459FFE",
  errorInk: "#FF9592",
  successInk: "#58B97B",
  warningInk: "#F2A93B",
  needsYou: "#FF8A4C",
  divider: "#FCFCFC14",
  humanBubble: "#242424",
  strongAction: "#FFFFFF",
  inkOnStrong: "#0B0B0B",
  selectedAccent: "#006CEB",
  mergeAction: "#BF5AF2",
  buttonFill: "#2C2C2E",
  mediaControl: "#5A5A5E",
  addedLine: "#58B97B26",
  removedLine: "#FF959226",
  hunkHeader: "#459FFE1F",
  elevatedShadow: "0 0 0 0.5px #FCFCFC14, 0 8px 28px #00000066",
};

export type ColorScheme = "light" | "dark";

/** Both palettes as hex, for surfaces drawn outside React such as Live Activities. */
export const themes: Record<ColorScheme, Theme> = { light, dark };

/** The scheme a `DarkScheme` subtree forces on everything inside it. */
export const ForcedScheme = createContext<ColorScheme | undefined>(undefined);

/** The scheme a `DarkScheme` forces here, or undefined where the system appearance applies. */
export function useForcedScheme(): ColorScheme | undefined {
  return use(ForcedScheme);
}

/** The palette in effect here as hex, for native props that can't read CSS variables. */
export function useTheme(): Theme {
  const forced = use(ForcedScheme);
  const system = useColorScheme();

  return themes[forced ?? (system === "dark" ? "dark" : "light")];
}

function adaptive(role: keyof Theme) {
  return { default: light[role], "@media (prefers-color-scheme: dark)": dark[role] };
}

/** The palette as CSS variables for `css.create`; each follows the system appearance. */
export const tokens = css.defineVars({
  paper: adaptive("paper"),
  groupedSheet: adaptive("groupedSheet"),
  groupedCard: adaptive("groupedCard"),
  elevated: adaptive("elevated"),
  opaqueCard: adaptive("opaqueCard"),
  translucentCard: adaptive("translucentCard"),
  label: adaptive("label"),
  secondaryLabel: adaptive("secondaryLabel"),
  tertiaryLabel: adaptive("tertiaryLabel"),
  inkOnSolid: adaptive("inkOnSolid"),
  link: adaptive("link"),
  errorInk: adaptive("errorInk"),
  successInk: adaptive("successInk"),
  warningInk: adaptive("warningInk"),
  needsYou: adaptive("needsYou"),
  divider: adaptive("divider"),
  humanBubble: adaptive("humanBubble"),
  strongAction: adaptive("strongAction"),
  inkOnStrong: adaptive("inkOnStrong"),
  selectedAccent: adaptive("selectedAccent"),
  mergeAction: adaptive("mergeAction"),
  buttonFill: adaptive("buttonFill"),
  mediaControl: adaptive("mediaControl"),
  addedLine: adaptive("addedLine"),
  removedLine: adaptive("removedLine"),
  hunkHeader: adaptive("hunkHeader"),
  elevatedShadow: adaptive("elevatedShadow"),
});

const VARIABLE_NAME = /^var\(--(.+)\)$/u;

function namesRole(key: string): key is keyof Theme {
  return Object.hasOwn(light, key);
}

/**
 * The custom properties behind `tokens`, pinned to the dark palette, for `DarkScheme`. This is
 * what `css.createTheme` makes at run time; its types don't accept a theme of named tokens in
 * `style`, so the provider takes the values instead.
 */
export const darkCustomProperties = Object.fromEntries(
  Object.keys(dark)
    .filter(namesRole)
    .map((role) => [String(tokens[role]).replace(VARIABLE_NAME, "$1"), dark[role]]),
);

/** The one spacing scale, Paper's 4pt grid plus the 6pt gap between a small glyph and its label. */
export const space = {
  tight: 4,
  glyphLabel: 6,
  control: 8,
  slot: 12,
  gutter: 16,
  sheet: 20,
  turn: 24,
  section: 32,
  empty: 48,
} as const;

/** Fixed dimensions that aren't gaps: hit targets, the glyph slot, the text column and lines. */
export const sizes = {
  target: 44,
  screenButton: 50,
  glyphSlot: 28,
  textColumn: 56,
  hairline: 0.5,
  chipPadding: 14,
  chipMaxWidth: 240,
  /** A chip on the composer's controls line, inside its 44pt target. */
  chipHeight: 32,
  /** The widest the project chip runs on the composer's line, leaving room for the model. */
  projectChipMaxWidth: 128,
  /** The least width of a one-line form field's label, so the fields line up. */
  formLabel: 96,
  /** The widest a stack of full-width buttons runs, so it doesn't stretch across an iPad. */
  actionColumn: 400,
} as const;

/** SF Symbol point sizes by where the symbol sits. */
export const iconSizes = {
  chip: 14,
  status: 16,
  activity: 18,
  row: 20,
  button: 20,
  chevron: 12,
} as const;

export type IconSize = keyof typeof iconSizes;

/**
 * The icon tile that leads a top-level Settings row, sized like the ones iOS Settings draws. Each
 * symbol fits a `glyph` square, so a wide folder and a narrow sparkle sit with the same margin.
 */
export const settingsTile = { size: 29, radius: 7, glyph: 18 } as const;

/** System colours, so a tile adapts to dark mode and Increase Contrast the way iOS Settings' tiles do. */
export const tileTints = {
  blue: PlatformColor("systemBlue"),
  purple: PlatformColor("systemPurple"),
  teal: PlatformColor("systemTeal"),
  indigo: PlatformColor("systemIndigo"),
  orange: PlatformColor("systemOrange"),
  gray: PlatformColor("systemGray"),
};

export type TileTint = keyof typeof tileTints;

/** A list row's swipe actions, filled with the system colours Mail uses for the same jobs. */
export const swipeTints = {
  pin: PlatformColor("systemOrange"),
  archive: PlatformColor("systemIndigo"),
} as const;

/** Photo markup's inks, iOS's dark system colours, since markup always draws on a dark canvas. */
export const markupInks = {
  red: "#FF453A",
  yellow: "#FFD60A",
  green: "#30D158",
  blue: "#0A84FF",
  white: "#FFFFFF",
} as const;

export type MarkupInk = keyof typeof markupInks;

/** Corner radii: code blocks and tiles, cards, bubbles, grouped sections, capsules. */
export const radii = {
  code: 12,
  card: 20,
  bubble: 22,
  group: 24,
  capsule: 999,
} as const;

/** Geometry the transcript's cards share: question options, tool and canvas cards. */
export const cards = {
  optionRadius: 16,
  selectedRing: 2,
  insetBlock: 10,
  optionInline: 14,
  headerGap: 2,
} as const;

/** How much a control fades while it can't be used, or while a finger is on it. */
export const opacities = {
  disabled: 0.4,
  pressed: 0.6,
} as const;

/** The app icon's plate and moon, drawn in code for the connect screen. */
export const appMark = {
  size: 96,
  glyph: 72,
  radius: 26,
  edge: 1,
  plateTop: "#232A44",
  plateBottom: "#0C1020",
  plateEdge: "#FFFFFF24",
  plateShadow: "0 8px 20px #0C10203D",
  moonFar: "#AFC1EE",
  moonNear: "#E6EEFF",
} as const;

/** The font for code and for a transcript set in monospace. */
export const MONOSPACE_FONT = "Menlo";

/** Paper's type roles as numbers, for native props such as `TextInput` and Markdown styles. */
export const typeScale = {
  sheetTitle: { fontSize: 22, lineHeight: 28, fontWeight: 600, letterSpacing: -0.22 },
  title: { fontSize: 17, lineHeight: 22, fontWeight: 600 },
  body: { fontSize: 17, lineHeight: 23, fontWeight: 400 },
  /** Body type with the open leading long transcript paragraphs need. */
  reading: { fontSize: 17, lineHeight: 26, fontWeight: 400 },
  rowTitle: { fontSize: 17, lineHeight: 22, fontWeight: 500 },
  rowLabel: { fontSize: 17, lineHeight: 22, fontWeight: 400 },
  content: { fontSize: 15, lineHeight: 21, fontWeight: 400 },
  button: { fontSize: 17, lineHeight: 22, fontWeight: 600 },
  cardButton: { fontSize: 15, lineHeight: 20, fontWeight: 500 },
  cardButtonStrong: { fontSize: 15, lineHeight: 20, fontWeight: 600 },
  meta: { fontSize: 13, lineHeight: 18, fontWeight: 400 },
  mono: { fontSize: 15, lineHeight: 21, fontWeight: 400, fontFamily: MONOSPACE_FONT },
  code: { fontSize: 13, lineHeight: 18, fontWeight: 400, fontFamily: MONOSPACE_FONT },
} as const;

/** Paper's type roles for React Strict DOM text, each in its default colour. */
export const textStyles = css.create({
  sheetTitle: { ...typeScale.sheetTitle, lineHeight: "28px", color: tokens.label },
  title: { ...typeScale.title, lineHeight: "22px", color: tokens.label },
  body: { ...typeScale.body, lineHeight: "23px", color: tokens.label },
  rowTitle: { ...typeScale.rowTitle, lineHeight: "22px", color: tokens.label },
  rowLabel: { ...typeScale.rowLabel, lineHeight: "22px", color: tokens.label },
  content: { ...typeScale.content, lineHeight: "21px", color: tokens.label },
  button: { ...typeScale.button, lineHeight: "22px", color: tokens.label },
  cardButton: { ...typeScale.cardButton, lineHeight: "20px", color: tokens.label },
  cardButtonStrong: { ...typeScale.cardButtonStrong, lineHeight: "20px", color: tokens.label },
  meta: {
    ...typeScale.meta,
    lineHeight: "18px",
    color: tokens.secondaryLabel,
    fontVariant: "tabular-nums",
  },
  mono: { ...typeScale.mono, lineHeight: "21px", color: tokens.label },
  code: { ...typeScale.code, lineHeight: "18px", color: tokens.label },
});

/** Text colours, named as their palette roles. */
export const textTones = css.create({
  label: { color: tokens.label },
  secondaryLabel: { color: tokens.secondaryLabel },
  tertiaryLabel: { color: tokens.tertiaryLabel },
  link: { color: tokens.link },
  errorInk: { color: tokens.errorInk },
  successInk: { color: tokens.successInk },
  warningInk: { color: tokens.warningInk },
  needsYou: { color: tokens.needsYou },
  inkOnSolid: { color: tokens.inkOnSolid },
  inkOnStrong: { color: tokens.inkOnStrong },
});

export type Tone = keyof typeof textTones;
