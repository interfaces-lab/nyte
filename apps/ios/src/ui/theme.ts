import { createContext, use } from "react";
import { PlatformColor, useColorScheme } from "react-native";
import { css } from "react-strict-dom";
import {
  colors,
  darkProperties,
  radius,
  space as ndsSpace,
  text as ndsText,
} from "@nyte-ai/ui/native-tokens";
import { platformScopes } from "@nyte-ai/ui/platform-colors";
import { iconTints } from "./icon-tints.ts";
import type { IconColors, IconTint } from "./icon-tints.ts";

function ndsRoles(scheme: ColorScheme) {
  const role = colors[scheme];
  const tint = platformScopes[scheme];

  return {
    paper: role.bgBase,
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
    selectedAccent: tint.blue.contentAccent,
    mergeAction: tint.purple.contentAccent,
    buttonFill: role.fillSecondary,
  };
}

const light = {
  ...ndsRoles("light"),
  humanBubble: "#F0EFED",
  strongAction: "#09090B",
  inkOnStrong: "#FFFFFF",
  groupedSheet: "#FBFBFA",
  sidebarShadeLeading: "#FFFFFF70",
  sidebarShadeMiddle: "#FFFFFFB8",
  sidebarShadeTrailing: "#FFFFFFF7",
  glassTint: "#F5F5F794",
  glassButtonTint: "#F3F3F599",
  glassDangerTint: `${platformScopes.light.red.buttonFill}24`,
  glassDangerInk: platformScopes.light.red.contentAccent,
  scrim: "#09090B24",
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

export type Theme = Record<keyof typeof light, string>;

const dark: Theme = {
  ...ndsRoles("dark"),
  humanBubble: "#2E2E2D",
  strongAction: "#FFFFFF",
  inkOnStrong: "#0B0B0B",
  groupedSheet: "#191919",
  sidebarShadeLeading: "#00000070",
  sidebarShadeMiddle: "#000000B8",
  sidebarShadeTrailing: "#000000F7",
  glassTint: "#1C1C1EA8",
  glassButtonTint: "#1C1C1E88",
  glassDangerTint: `${platformScopes.dark.red.buttonFill}73`,
  glassDangerInk: platformScopes.dark.red.contentPrimary,
  scrim: "#00000066",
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

export const themes: Record<ColorScheme, Theme> = { light, dark };

export const ForcedScheme = createContext<ColorScheme | undefined>(undefined);

export function useForcedScheme(): ColorScheme | undefined {
  return use(ForcedScheme);
}

function useScheme(): ColorScheme {
  const forced = use(ForcedScheme);
  const system = useColorScheme();

  return forced ?? (system === "dark" ? "dark" : "light");
}

export function useTheme(): Theme {
  return themes[useScheme()];
}

export function useIconTint(tint: IconTint): IconColors {
  return iconTints[useScheme()][tint];
}

function adaptive(role: keyof Theme) {
  return { default: light[role], "@media (prefers-color-scheme: dark)": dark[role] };
}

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
  glassDangerTint: adaptive("glassDangerTint"),
  glassDangerInk: adaptive("glassDangerInk"),
  scrim: adaptive("scrim"),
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

export const darkCustomProperties = {
  ...darkProperties,
  ...Object.fromEntries(
    Object.keys(dark)
      .filter(namesRole)
      .map((role) => [String(tokens[role]).replace(VARIABLE_NAME, "$1"), dark[role]]),
  ),
};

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

export const sizes = {
  target: 44,
  screenButton: 50,
  glyphSlot: 28,
  textColumn: 56,
  hairline: 0.5,
  chipPadding: 14,
  chipMaxWidth: 240,
  projectChipMaxWidth: 128,
  formLabel: 96,
  wheelRow: 46,
  wheelChoice: 54,
  effortChip: 36,
  actionColumn: 400,
} as const;

export const iconSizes = {
  navigation: 24,
  chip: 14,
  status: 16,
  activity: 18,
  row: 20,
  button: 20,
  chevron: 12,
  section: 13,
  sidebarSection: 20,
} as const;

export type IconSize = keyof typeof iconSizes;

export const settingsTile = { size: 29, radius: 8, glyph: 19 } as const;

export const statusDot = { size: 12, ring: 2, overhang: 3 } as const;

export const tileTints = {
  blue: PlatformColor("systemBlue"),
  purple: PlatformColor("systemPurple"),
  teal: PlatformColor("systemTeal"),
  indigo: PlatformColor("systemIndigo"),
  orange: PlatformColor("systemOrange"),
  gray: PlatformColor("systemGray"),
  green: PlatformColor("systemGreen"),
  red: PlatformColor("systemRed"),
  black: PlatformColor("darkText"),
};

export type TileTint = keyof typeof tileTints;

export const swipeTints = {
  pin: PlatformColor("systemOrange"),
  pinInk: PlatformColor("darkText"),
  archive: "#5856D6",
  archiveInk: "#FFFFFF",
  destructive: PlatformColor("systemRed"),
  destructiveInk: "#FFFFFF",
} as const;

export const markupInks = {
  red: "#FF453A",
  yellow: "#FFD60A",
  green: "#30D158",
  blue: "#0A84FF",
  white: "#FFFFFF",
} as const;

export type MarkupInk = keyof typeof markupInks;

export const radii = {
  tile: radius.control,
  code: radius.card,
  card: radius.surface,
  bubble: ndsSpace.s5,
  group: radius.surface,
  capsule: radius.pill,
  composer: sizes.target / 2 + space.glyphLabel,
} as const;

export const cards = {
  optionRadius: 16,
  selectedRing: 2,
  insetBlock: 10,
  optionInline: 14,
  headerGap: 2,
  questionInset: 10,
} as const;

export const commandPanel = {
  height: 456,
  maxWidth: 560,
  inset: 10,
  rowRadius: 14,
  slot: settingsTile.size,
  grabberWidth: 36,
  grabberHeight: 4,
} as const;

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

export const opacities = {
  disabled: 0.4,
  pressed: 0.6,
} as const;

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

export const typeScale = {
  sidebarNav: { fontSize: 22, lineHeight: 28, fontWeight: 400 },
  sheetTitle: { fontSize: 22, lineHeight: 28, fontWeight: 600, letterSpacing: -0.22 },
  greeting: { fontSize: 34, lineHeight: 40, fontWeight: 600, letterSpacing: -1 },
  effortValue: { fontSize: 28, lineHeight: 34, fontWeight: 500, letterSpacing: -0.7 },
  chipLabel: { fontSize: 14, lineHeight: 18, fontWeight: 500 },
  title: { fontSize: 17, lineHeight: 22, fontWeight: 600 },
  hostName: { fontSize: 16, lineHeight: 20, fontWeight: 600 },
  body: { fontSize: 17, lineHeight: 24, fontWeight: 400 },
  reading: { fontSize: 17, lineHeight: 24, fontWeight: 400 },
  readingSection: { fontSize: 20, lineHeight: 26, fontWeight: 600, letterSpacing: -0.2 },
  readingSubsection: { fontSize: 18, lineHeight: 24, fontWeight: 600 },
  rowTitle: { fontSize: 17, lineHeight: 22, fontWeight: 500 },
  rowLabel: { fontSize: 17, lineHeight: 24, fontWeight: 400 },
  content: { fontSize: 15, lineHeight: 20, fontWeight: 400 },
  button: { fontSize: 17, lineHeight: 22, fontWeight: 600 },
  cardButton: { fontSize: 15, lineHeight: 20, fontWeight: 500 },
  cardButtonStrong: { fontSize: 15, lineHeight: 20, fontWeight: 600 },
  meta: { ...ndsText.base, fontWeight: 400 },
  listTitle: { fontSize: 17, lineHeight: 24, fontWeight: 400 },
  listDetail: { ...ndsText.base, fontWeight: 400 },
  sectionLabel: { fontSize: 13, lineHeight: 16, fontWeight: 500 },
  stamp: { ...ndsText.sm, fontWeight: 400 },
  sidebarSection: { fontSize: 17, lineHeight: 22, fontWeight: 500 },
  sidebarPinned: { fontSize: 17, lineHeight: 22, fontWeight: 600 },
  sidebarRow: { fontSize: 17, lineHeight: 24, fontWeight: 400 },
  sidebarMore: { fontSize: 17, lineHeight: 24, fontWeight: 400 },
  mono: { fontSize: 15, lineHeight: 21, fontWeight: 400, fontFamily: MONOSPACE_FONT },
  monoReading: { fontSize: 14, lineHeight: 22, fontWeight: 400, fontFamily: MONOSPACE_FONT },
  monoTitle: { fontSize: 15, lineHeight: 21, fontWeight: 600, fontFamily: MONOSPACE_FONT },
  monoSheetTitle: { fontSize: 18, lineHeight: 24, fontWeight: 600, fontFamily: MONOSPACE_FONT },
  code: { fontSize: 13, lineHeight: 18, fontWeight: 400, fontFamily: MONOSPACE_FONT },
} as const;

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
  listTitle: { ...typeScale.listTitle, lineHeight: "24px", color: tokens.label },
  sectionLabel: {
    ...typeScale.sectionLabel,
    lineHeight: "16px",
    color: tokens.secondaryLabel,
    fontVariant: "tabular-nums",
  },
  sidebarSection: { ...typeScale.sidebarSection, lineHeight: "22px", color: tokens.secondaryLabel },
  sidebarPinned: { ...typeScale.sidebarPinned, lineHeight: "22px", color: tokens.secondaryLabel },
  sidebarRow: { ...typeScale.sidebarRow, lineHeight: "24px", color: tokens.label },
  sidebarMore: { ...typeScale.sidebarMore, lineHeight: "24px", color: tokens.secondaryLabel },
  mono: { ...typeScale.mono, lineHeight: "21px", color: tokens.label },
  code: { ...typeScale.code, lineHeight: "18px", color: tokens.label },
});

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
