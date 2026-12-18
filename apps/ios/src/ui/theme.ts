import { createContext, use } from "react";
import { PlatformColor, useColorScheme } from "react-native";
import { css } from "react-strict-dom";
import { colors, radius, space as ndsSpace } from "@nyte-ai/ui/native-tokens";
import { platformScopes } from "@nyte-ai/ui/platform-colors";
import { iconTints } from "./icon-tints.ts";
import type { IconColors, IconTint } from "./icon-tints.ts";

function ndsRoles(scheme: ColorScheme) {
  const role = colors[scheme];
  const tint = platformScopes[scheme];

  return {
    paper: role.bgBase,
    groupedSheet: role.bgChrome,
    groupedCard: role.bgElevated,
    elevated: role.bgElevated,
    opaqueCard: role.bgMuted,
    translucentCard: role.fillTertiary,
    label: role.contentPrimary,
    secondaryLabel: role.contentSecondary,
    tertiaryLabel: role.contentTertiary,
    inkOnSolid: role.contentOnInteractiveStrong,
    link: tint.blue.contentAccent,
    errorInk: tint.red.contentAccent,
    successInk: tint.green.contentAccent,
    warningInk: tint.yellow.contentAccent,
    needsYou: tint.blue.contentAccent,
    divider: role.strokeQuaternary,
    quietRule: role.strokeTertiary,
    humanBubble: role.bgInteractiveStrong,
    strongAction: role.bgInteractiveStrong,
    inkOnStrong: role.contentOnInteractiveStrong,
    selectedAccent: tint.blue.contentAccent,
    mergeAction: tint.purple.contentAccent,
    buttonFill: role.fillSecondary,
  };
}

const light = {
  ...ndsRoles("light"),
  sidebarShadeLeading: "#FFFFFF70",
  sidebarShadeMiddle: "#FFFFFFB8",
  sidebarShadeTrailing: "#FFFFFFF7",
  glassTint: "#F5F5F794",
  glassButtonTint: "#F3F3F599",
  trayLens: "#11111314",
  chipOnFill: "#FFFFFF",
  trackMark: "#9A9AA2",
  trackMarkOnFill: "#FFFFFF6B",
  mediaControl: "#3A3A3C",
  addedLine: "#0070411A",
  removedLine: "#CE2C311A",
  hunkHeader: "#0C64C114",
  elevatedShadow: "0 0 0 0.5px #14141414, 0 8px 28px #0000001F",
  cardShadow: "0 1px 2px #09090B08, 0 6px 18px -8px #09090B24",
  grabber: "#D4D4D8",
  bannerSurface: "#EDF5FF",
  bannerErrorSurface: "#FDEEEE",
  bannerOfflineSurface: "#F6EFE4",
  bannerOfflineRule: "#945C0024",
};

/**
 * The palette's roles: NDS's colours where NDS names the role, and the app's own for glass,
 * sidebar shades, banners, media and diffs. Pending requests and links share NDS's blue.
 */
export type Theme = Record<keyof typeof light, string>;

const dark: Theme = {
  ...ndsRoles("dark"),
  sidebarShadeLeading: "#00000070",
  sidebarShadeMiddle: "#000000B8",
  sidebarShadeTrailing: "#000000F7",
  glassTint: "#1C1C1EA8",
  glassButtonTint: "#1C1C1E88",
  trayLens: "#FFFFFF1C",
  chipOnFill: "#3A3A3C",
  trackMark: "#636366",
  trackMarkOnFill: "#0B0B0B6B",
  mediaControl: "#5A5A5E",
  addedLine: "#58B97B26",
  removedLine: "#FF959226",
  hunkHeader: "#459FFE1F",
  elevatedShadow: "0 0 0 0.5px #FCFCFC14, 0 8px 28px #00000066",
  cardShadow: "0 1px 2px #00000026, 0 8px 22px -10px #00000080",
  grabber: "#5A5A5E",
  bannerSurface: "#152437",
  bannerErrorSurface: "#301C1E",
  bannerOfflineSurface: "#231D14",
  bannerOfflineRule: "#FFBE5529",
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

function useScheme(): ColorScheme {
  const forced = use(ForcedScheme);
  const system = useColorScheme();

  return forced ?? (system === "dark" ? "dark" : "light");
}

/** The palette in effect here as hex, for native props that can't read CSS variables. */
export function useTheme(): Theme {
  return themes[useScheme()];
}

/** Paired symbol and background colors for Settings and command rows. */
export function useIconTint(tint: IconTint): IconColors {
  return iconTints[useScheme()][tint];
}

function adaptive(role: keyof Theme) {
  return { default: light[role], "@media (prefers-color-scheme: dark)": dark[role] };
}

/** The palette as CSS variables for `css.create`; each follows the system appearance. */
export const tokens = css.defineVars({
  paper: adaptive("paper"),
  sidebarShadeLeading: adaptive("sidebarShadeLeading"),
  sidebarShadeMiddle: adaptive("sidebarShadeMiddle"),
  sidebarShadeTrailing: adaptive("sidebarShadeTrailing"),
  groupedSheet: adaptive("groupedSheet"),
  groupedCard: adaptive("groupedCard"),
  elevated: adaptive("elevated"),
  opaqueCard: adaptive("opaqueCard"),
  translucentCard: adaptive("translucentCard"),
  glassTint: adaptive("glassTint"),
  glassButtonTint: adaptive("glassButtonTint"),
  trayLens: adaptive("trayLens"),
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
  quietRule: adaptive("quietRule"),
  humanBubble: adaptive("humanBubble"),
  strongAction: adaptive("strongAction"),
  inkOnStrong: adaptive("inkOnStrong"),
  selectedAccent: adaptive("selectedAccent"),
  mergeAction: adaptive("mergeAction"),
  buttonFill: adaptive("buttonFill"),
  chipOnFill: adaptive("chipOnFill"),
  trackMark: adaptive("trackMark"),
  trackMarkOnFill: adaptive("trackMarkOnFill"),
  mediaControl: adaptive("mediaControl"),
  addedLine: adaptive("addedLine"),
  removedLine: adaptive("removedLine"),
  hunkHeader: adaptive("hunkHeader"),
  elevatedShadow: adaptive("elevatedShadow"),
  cardShadow: adaptive("cardShadow"),
  grabber: adaptive("grabber"),
  bannerSurface: adaptive("bannerSurface"),
  bannerErrorSurface: adaptive("bannerErrorSurface"),
  bannerOfflineSurface: adaptive("bannerOfflineSurface"),
  bannerOfflineRule: adaptive("bannerOfflineRule"),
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

/** The one spacing scale, NDS's 4pt steps named by where each gap sits. */
export const space = {
  tight: ndsSpace.s1,
  glyphLabel: ndsSpace.s1_5,
  control: ndsSpace.s2,
  slot: ndsSpace.s3,
  gutter: ndsSpace.s4,
  sheet: ndsSpace.s5,
  turn: ndsSpace.s6,
  section: ndsSpace.s8,
  empty: ndsSpace.s8 + ndsSpace.s4,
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
  /** The widest the project chip runs on the composer's line, leaving room for the model. */
  projectChipMaxWidth: 128,
  /** The least width of a one-line form field's label, so the fields line up. */
  formLabel: 96,
  /** A row of the model sheet's list. */
  wheelRow: 46,
  /** The model sheet's chosen row, tall enough for the effort chip inside it. */
  wheelChoice: 54,
  /** The effort chip inside the chosen model's row. */
  effortChip: 36,
  /** The widest a stack of full-width buttons runs, so it doesn't stretch across an iPad. */
  actionColumn: 400,
} as const;

/** SF Symbol point sizes by where the symbol sits. */
export const iconSizes = {
  navigation: 24,
  chip: 14,
  status: 16,
  activity: 18,
  row: 20,
  button: 20,
  chevron: 12,
  /** The folder before a workspace's name over its card of chats. */
  section: 13,
  sidebarSection: 20,
} as const;

export type IconSize = keyof typeof iconSizes;

/**
 * The icon tile that leads a top-level Settings row, sized like the ones iOS Settings draws. Each
 * symbol fits a `glyph` square, so a wide folder and a narrow sparkle sit with the same margin.
 */
export const settingsTile = { size: 29, radius: 8, glyph: 19 } as const;

export const iconLight = { rimOpacity: 0.075, dropOpacity: 0.085, drop: "#00000016" } as const;

/** Brand gradients for chat providers in both appearances. */
export const providerTints = {
  claude: ["#EBA083", "#D97757", "#C25E3D"],
  openai: ["#4A4A50", "#1C1C1F", "#0A0A0B"],
  gemini: ["#6FA8FF", "#4B7BF5", "#7B5CE6"],
  nyte: ["#3B4266", "#232A44", "#0C1020"],
} as const satisfies Record<string, readonly [string, string, string]>;

/** A lit tile's geometry and light: its size, corner, rim and the two drops. */
export const litTile = {
  size: 28,
  radius: 8,
  glyph: 16,
  rimLight: "#FFFFFF",
  rimShade: "#000000",
  rimLightOpacity: 0.45,
  rimShadeOpacity: 0.16,
  drop: "#09090B",
  dropOpacity: 0.18,
  glyphDrop: "#000000",
  glyphDropOpacity: 0.28,
  ink: "#FFFFFF",
} as const;

/** The dot on a chat's tile that says it wants something: its size, ring and how far it overhangs. */
export const statusDot = { size: 12, ring: 2, overhang: 3 } as const;

/** System colours, so a tile adapts to dark mode and Increase Contrast the way iOS Settings' tiles do. */
export const tileTints = {
  blue: PlatformColor("systemBlue"),
  purple: PlatformColor("systemPurple"),
  teal: PlatformColor("systemTeal"),
  indigo: PlatformColor("systemIndigo"),
  orange: PlatformColor("systemOrange"),
  gray: PlatformColor("systemGray"),
  green: PlatformColor("systemGreen"),
  red: PlatformColor("systemRed"),
  /** Black in both appearances, as iOS Settings' black tiles stay. */
  black: PlatformColor("darkText"),
};

export type TileTint = keyof typeof tileTints;

/** Swipe actions pair each fill with readable text and symbols in both appearances. */
export const swipeTints = {
  pin: PlatformColor("systemOrange"),
  pinInk: PlatformColor("darkText"),
  archive: "#5856D6",
  archiveInk: "#FFFFFF",
  destructive: PlatformColor("systemRed"),
  destructiveInk: "#FFFFFF",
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

/** Corner radii from NDS: status tiles, code blocks and tiles, cards, bubbles, grouped sections, capsules. */
export const radii = {
  tile: radius.control,
  code: radius.card,
  card: radius.surface,
  bubble: radius.surface,
  group: radius.surface,
  capsule: radius.pill,
} as const;

/** Geometry the transcript's cards share: question options, tool and canvas cards. */
export const cards = {
  optionRadius: 16,
  selectedRing: 2,
  insetBlock: 10,
  optionInline: 14,
  headerGap: 2,
  /** The padding of a question card around its heading, options and actions. */
  questionInset: 10,
} as const;

/**
 * Geometry of the command panel that drops from the top: its corners, the inset its search row and
 * rows keep from its edge and between a row's parts, a row's rounded highlight and glyph slot, and
 * its grabber.
 */
export const commandPanel = {
  height: 456,
  maxWidth: 560,
  radius: 28,
  inset: 10,
  rowRadius: 14,
  slot: 28,
  grabberWidth: 36,
  grabberHeight: 4,
} as const;

/** Home sidebar geometry, measured within the shared screen inset. */
export const sidebarMetrics = {
  navRow: 56,
  navGap: space.tight,
  navTop: space.control,
  navBelow: space.gutter,
  sectionGap: space.control,
  header: sizes.target,
  pinnedHeader: 36,
  headerStart: space.tight,
  sectionGlyph: iconSizes.sidebarSection,
  row: sizes.target,
  activityRow: 56,
  rowStart: 32,
  rowEnd: space.glyphLabel,
  detailGap: 2,
  timestampWidth: 32,
  activityStampTop: 3,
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

const MONOSPACE_FONT = "Menlo";

/** Paper's type roles as numbers, for native props such as `TextInput` and Markdown styles. */
export const typeScale = {
  sidebarNav: { fontSize: 22, lineHeight: 28, fontWeight: 400 },
  sheetTitle: { fontSize: 22, lineHeight: 28, fontWeight: 600, letterSpacing: -0.22 },
  /** Home's greeting. */
  greeting: { fontSize: 34, lineHeight: 40, fontWeight: 600, letterSpacing: -1 },
  /** The effort a model thinks at, over its track. */
  effortValue: { fontSize: 28, lineHeight: 34, fontWeight: 500, letterSpacing: -0.7 },
  /** A short word in a small chip, such as the effort beside the chosen model. */
  chipLabel: { fontSize: 14, lineHeight: 18, fontWeight: 500 },
  title: { fontSize: 17, lineHeight: 22, fontWeight: 600 },
  /** The host's name in the header's host pill. */
  hostName: { fontSize: 16, lineHeight: 20, fontWeight: 600 },
  body: { fontSize: 17, lineHeight: 24, fontWeight: 400 },
  /** Body type for transcript paragraphs. */
  reading: { fontSize: 17, lineHeight: 24, fontWeight: 400 },
  /** A second-level heading in a transcript reply. */
  readingSection: { fontSize: 20, lineHeight: 26, fontWeight: 600, letterSpacing: -0.2 },
  /** A third-level heading in a transcript reply. */
  readingSubsection: { fontSize: 18, lineHeight: 24, fontWeight: 600 },
  rowTitle: { fontSize: 17, lineHeight: 22, fontWeight: 500 },
  rowLabel: { fontSize: 17, lineHeight: 24, fontWeight: 400 },
  content: { fontSize: 15, lineHeight: 20, fontWeight: 400 },
  button: { fontSize: 17, lineHeight: 22, fontWeight: 600 },
  cardButton: { fontSize: 15, lineHeight: 20, fontWeight: 500 },
  cardButtonStrong: { fontSize: 15, lineHeight: 20, fontWeight: 600 },
  meta: { fontSize: 13, lineHeight: 18, fontWeight: 400 },
  /** A chat's title in a card of chats. */
  listTitle: { fontSize: 17, lineHeight: 24, fontWeight: 400 },
  /** A chat's status line under its title. */
  listDetail: { fontSize: 13, lineHeight: 18, fontWeight: 400 },
  /** A section's name over a card, and a short count. */
  sectionLabel: { fontSize: 13, lineHeight: 16, fontWeight: 500 },
  /** A time at a row's end. */
  stamp: { fontSize: 12, lineHeight: 16, fontWeight: 400 },
  /** A run state's word at the end of a command panel row. */
  stateWord: { fontSize: 12, lineHeight: 16, fontWeight: 500 },
  /** A section's name in Home's sidebar, such as a workspace. */
  sidebarSection: { fontSize: 17, lineHeight: 22, fontWeight: 500 },
  sidebarPinned: { fontSize: 17, lineHeight: 22, fontWeight: 600 },
  /** A chat's title in Home's sidebar. */
  sidebarRow: { fontSize: 17, lineHeight: 24, fontWeight: 400 },
  sidebarStatus: { fontSize: 13, lineHeight: 18, fontWeight: 400 },
  sidebarStamp: { fontSize: 13, lineHeight: 18, fontWeight: 400 },
  /** "Show N more" under a section of Home's sidebar. */
  sidebarMore: { fontSize: 17, lineHeight: 24, fontWeight: 400 },
  mono: { fontSize: 15, lineHeight: 21, fontWeight: 400, fontFamily: MONOSPACE_FONT },
  /** Transcript paragraphs set in monospace, optically matched to `reading`. */
  monoReading: { fontSize: 14, lineHeight: 22, fontWeight: 400, fontFamily: MONOSPACE_FONT },
  /** Markdown headings set in monospace, optically matched to `title`. */
  monoTitle: { fontSize: 15, lineHeight: 21, fontWeight: 600, fontFamily: MONOSPACE_FONT },
  /** Top-level Markdown heading set in monospace, optically matched to `sheetTitle`. */
  monoSheetTitle: { fontSize: 18, lineHeight: 24, fontWeight: 600, fontFamily: MONOSPACE_FONT },
  code: { fontSize: 13, lineHeight: 18, fontWeight: 400, fontFamily: MONOSPACE_FONT },
} as const;

/** Paper's type roles for React Strict DOM text, each in its default colour. */
export const textStyles = css.create({
  sidebarNav: { ...typeScale.sidebarNav, lineHeight: "28px", color: tokens.label },
  sheetTitle: { ...typeScale.sheetTitle, lineHeight: "28px", color: tokens.label },
  greeting: { ...typeScale.greeting, lineHeight: "40px", color: tokens.label },
  effortValue: { ...typeScale.effortValue, lineHeight: "34px", color: tokens.label },
  chipLabel: { ...typeScale.chipLabel, lineHeight: "18px", color: tokens.secondaryLabel },
  title: { ...typeScale.title, lineHeight: "22px", color: tokens.label },
  hostName: { ...typeScale.hostName, lineHeight: "20px", color: tokens.label },
  body: { ...typeScale.body, lineHeight: "24px", color: tokens.label },
  rowTitle: { ...typeScale.rowTitle, lineHeight: "22px", color: tokens.label },
  rowLabel: { ...typeScale.rowLabel, lineHeight: "24px", color: tokens.label },
  content: { ...typeScale.content, lineHeight: "20px", color: tokens.label },
  button: { ...typeScale.button, lineHeight: "22px", color: tokens.label },
  cardButton: { ...typeScale.cardButton, lineHeight: "20px", color: tokens.label },
  cardButtonStrong: { ...typeScale.cardButtonStrong, lineHeight: "20px", color: tokens.label },
  meta: {
    ...typeScale.meta,
    lineHeight: "18px",
    color: tokens.secondaryLabel,
    fontVariant: "tabular-nums",
  },
  listTitle: { ...typeScale.listTitle, lineHeight: "24px", color: tokens.label },
  listDetail: { ...typeScale.listDetail, lineHeight: "18px", color: tokens.tertiaryLabel },
  sectionLabel: {
    ...typeScale.sectionLabel,
    lineHeight: "16px",
    color: tokens.secondaryLabel,
    fontVariant: "tabular-nums",
  },
  stamp: {
    ...typeScale.stamp,
    lineHeight: "16px",
    color: tokens.tertiaryLabel,
    fontVariant: "tabular-nums",
  },
  stateWord: { ...typeScale.stateWord, lineHeight: "16px", color: tokens.secondaryLabel },
  sidebarSection: { ...typeScale.sidebarSection, lineHeight: "22px", color: tokens.secondaryLabel },
  sidebarPinned: { ...typeScale.sidebarPinned, lineHeight: "22px", color: tokens.secondaryLabel },
  sidebarRow: { ...typeScale.sidebarRow, lineHeight: "24px", color: tokens.label },
  sidebarStatus: { ...typeScale.sidebarStatus, lineHeight: "18px", color: tokens.secondaryLabel },
  sidebarStamp: {
    ...typeScale.sidebarStamp,
    lineHeight: "18px",
    color: tokens.secondaryLabel,
    fontVariant: "tabular-nums",
  },
  sidebarMore: { ...typeScale.sidebarMore, lineHeight: "24px", color: tokens.secondaryLabel },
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
