import { css } from "react-strict-dom";
import { PlatformColor, useColorScheme } from "react-native";
import type { MarkdownStyle } from "react-native-enriched-markdown";
import { platformScopes } from "@nyte-ai/ui/platform-colors";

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
  glassFill: "#FFFFFF",
  divider: "#14141414",
  humanBubble: "#0B0B0B",
  assistantFill: "#F2F2F2",
  paperCard: "#FFFFFF",
  errorFill: "#CE2C3114",
  strongAction: "#0B0B0B",
  inkOnStrong: "#FFFFFF",
  selectedAccent: "#006CEB",
  buttonFill: "#F2F2F2",
  mediaControl: "#3A3A3C",
  working: "#0C64C1",
  retrying: "#9A5B00",
  needsYou: "#C4410B",
  failed: "#CE2C31",
  finished: "#007041",
  neutral: "#6B6B70",
  addedInk: "#007041",
  removedInk: "#CE2C31",
  addedLine: "#0070411A",
  removedLine: "#CE2C311A",
  hunkHeader: "#0C64C114",
  elevatedShadow: "0 0 0 0.5px #14141414, 0 8px 28px #0000001F",
};

const dark: Record<keyof typeof light, string> = {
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
  glassFill: "#2C2C2E",
  divider: "#FCFCFC14",
  humanBubble: "#242424",
  assistantFill: "#202020",
  paperCard: "#202020",
  errorFill: "#FF959214",
  strongAction: "#FFFFFF",
  inkOnStrong: "#0B0B0B",
  selectedAccent: "#006CEB",
  buttonFill: "#2C2C2E",
  mediaControl: "#5A5A5E",
  working: "#459FFE",
  retrying: "#F2A93B",
  needsYou: "#FF8A4C",
  failed: "#FF9592",
  finished: "#58B97B",
  neutral: "#EBEBF599",
  addedInk: "#58B97B",
  removedInk: "#FF9592",
  addedLine: "#58B97B26",
  removedLine: "#FF959226",
  hunkHeader: "#459FFE1F",
  elevatedShadow: "0 0 0 0.5px #FCFCFC14, 0 8px 28px #00000066",
};

export type Theme = Record<keyof typeof light, string>;

export type ColorScheme = "light" | "dark";

export const themes: Record<ColorScheme, Theme> = { light, dark };

export function useTheme(): Theme {
  return useColorScheme() === "dark" ? dark : light;
}

function scheme(key: keyof Theme) {
  return {
    default: light[key],
    "@media (prefers-color-scheme: dark)": dark[key],
  };
}

export const tokens = css.defineVars({
  paper: scheme("paper"),
  groupedCard: scheme("groupedCard"),
  elevated: scheme("elevated"),
  opaqueCard: scheme("opaqueCard"),
  translucentCard: scheme("translucentCard"),
  label: scheme("label"),
  secondaryLabel: scheme("secondaryLabel"),
  tertiaryLabel: scheme("tertiaryLabel"),
  inkOnSolid: scheme("inkOnSolid"),
  link: scheme("link"),
  errorInk: scheme("errorInk"),
  successInk: scheme("successInk"),
  divider: scheme("divider"),
  humanBubble: scheme("humanBubble"),
  assistantFill: scheme("assistantFill"),
  paperCard: scheme("paperCard"),
  errorFill: scheme("errorFill"),
  strongAction: scheme("strongAction"),
  inkOnStrong: scheme("inkOnStrong"),
  buttonFill: scheme("buttonFill"),
  working: scheme("working"),
  retrying: scheme("retrying"),
  needsYou: scheme("needsYou"),
  failed: scheme("failed"),
  finished: scheme("finished"),
  neutral: scheme("neutral"),
  addedInk: scheme("addedInk"),
  removedInk: scheme("removedInk"),
  addedLine: scheme("addedLine"),
  removedLine: scheme("removedLine"),
  hunkHeader: scheme("hunkHeader"),
  elevatedShadow: scheme("elevatedShadow"),
});

export const space = {
  hairline: 4,
  control: 8,
  slot: 12,
  gutter: 16,
  sheet: 20,
  turn: 24,
  section: 32,
  empty: 48,
} as const;

export const layout = {
  gutter: 16,
  inset: 20,
  slot: 28,
  slotGap: 12,
  textColumn: 56,
  answerInset: 40,
  target: 44,
  controlGap: 8,
  hairline: 0.5,
  glyphLabelGap: 6,
  chipStart: 14,
  chipEnd: 16,
  chipMaxWidth: 240,
  screenButton: 50,
  accessibilityFontScale: 1.6,
} as const;

interface LaneSpec {
  readonly inset: number;
  readonly slot: number;
  readonly gap: number;
  readonly separated: boolean;
}

export const lanes = {
  list: { inset: layout.gutter, slot: layout.slot, gap: layout.slotGap, separated: true },
  sheet: { inset: layout.inset, slot: 24, gap: layout.slotGap, separated: true },
  status: { inset: layout.inset, slot: 16, gap: layout.controlGap, separated: false },
  menu: { inset: layout.gutter, slot: 20, gap: layout.slotGap, separated: false },
  plain: { inset: layout.gutter, slot: 0, gap: 0, separated: true },
  strip: { inset: layout.gutter, slot: 16, gap: 10, separated: false },
} as const satisfies Record<string, LaneSpec>;

export type LaneKind = keyof typeof lanes;

export const rowHeights = {
  compact: 44,
  single: 52,
  detail: 56,
  double: 60,
  tall: 68,
} as const;

export type RowHeight = keyof typeof rowHeights;

const DIFF_LINE_NUMBER = 36;

export const diffLayout = {
  lineNumber: DIFF_LINE_NUMBER,
  sign: layout.textColumn - DIFF_LINE_NUMBER,
  hunkGap: layout.controlGap,
  sectionTop: 14,
} as const;

export const glyphs = {
  chip: 14,
  status: 16,
  activity: 18,
  row: 20,
  button: 20,
  chevron: 12,
  check: 17,
  empty: 36,
} as const;

/** The icon tile that leads a top-level Settings row, sized like the ones iOS Settings draws. */
export const settingsTile = { size: 29, radius: 7, glyph: 16 } as const;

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

export const radii = {
  code: 12,
  card: 20,
  bubble: 22,
  group: 24,
  capsule: 999,
};

export const cardParts = {
  optionRadius: 16,
  selectedRing: 2,
  insetBlock: 10,
  optionInline: 14,
  headerGap: 2,
} as const;

export const states = {
  disabledOpacity: 0.4,
  pressedOpacity: 0.6,
  skeletonStill: 0.6,
} as const;

export const transcript = {
  bubbleBlock: 10,
  photo: 180,
  timestamp: 36,
  pendingOpacity: 0.6,
} as const;

export const camera = {
  reticle: 240,
  reticleCorner: 44,
  reticleStroke: 4,
  reticleRadius: 28,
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

const MONO = "Menlo";

export const typeScale = {
  sheetTitle: { fontSize: 22, lineHeight: 28, fontWeight: 600, letterSpacing: -0.22 },
  title: { fontSize: 17, lineHeight: 22, fontWeight: 600 },
  body: { fontSize: 17, lineHeight: 23, fontWeight: 400 },
  rowTitle: { fontSize: 17, lineHeight: 22, fontWeight: 500 },
  rowLabel: { fontSize: 17, lineHeight: 22, fontWeight: 400 },
  content: { fontSize: 15, lineHeight: 21, fontWeight: 400 },
  button: { fontSize: 17, lineHeight: 22, fontWeight: 600 },
  cardButton: { fontSize: 15, lineHeight: 20, fontWeight: 500 },
  cardButtonStrong: { fontSize: 15, lineHeight: 20, fontWeight: 600 },
  meta: { fontSize: 13, lineHeight: 18, fontWeight: 400 },
  mono: { fontSize: 15, lineHeight: 21, fontWeight: 400, fontFamily: MONO },
  code: { fontSize: 13, lineHeight: 18, fontWeight: 400, fontFamily: MONO },
} as const;

export const textStyles = css.create({
  sheetTitle: {
    ...typeScale.sheetTitle,
    lineHeight: "28px",
    color: tokens.label,
  },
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

export const textTones = css.create({
  label: { color: tokens.label },
  secondary: { color: tokens.secondaryLabel },
  tertiary: { color: tokens.tertiaryLabel },
  link: { color: tokens.link },
  error: { color: tokens.errorInk },
  success: { color: tokens.successInk },
  onSolid: { color: tokens.inkOnSolid },
  onStrong: { color: tokens.inkOnStrong },
  working: { color: tokens.working },
  retrying: { color: tokens.retrying },
  needsYou: { color: tokens.needsYou },
  failed: { color: tokens.failed },
  finished: { color: tokens.finished },
  neutral: { color: tokens.neutral },
  added: { color: tokens.addedInk },
  removed: { color: tokens.removedInk },
});

export type TranscriptFont = "system" | "monospaced";

const AGENT_LINK = "^agent:.";

export const FILE_LINK = String.raw`^(file:|(?![a-zA-Z][a-zA-Z\d+.-]*:|#))`;

export function markdownStyle(
  theme: Theme,
  transcriptFont: TranscriptFont,
  colorScheme: ColorScheme,
): MarkdownStyle {
  const prose = transcriptFont === "monospaced" ? { fontFamily: MONO } : undefined;
  const scopes = platformScopes[colorScheme];

  const body = {
    ...typeScale.body,
    ...prose,
    fontWeight: String(typeScale.body.fontWeight),
    color: theme.label,
  };

  const heading = {
    ...typeScale.title,
    fontWeight: String(typeScale.title.fontWeight),
    color: theme.label,
  };

  const citation = {
    color: theme.link,
    backgroundColor: theme.groupedCard,
    underline: false,
    pill: { borderRadius: radii.capsule, paddingHorizontal: 6, paddingVertical: 1 },
  };

  return {
    paragraph: body,
    h1: {
      ...typeScale.sheetTitle,
      fontWeight: String(typeScale.sheetTitle.fontWeight),
      color: theme.label,
    },
    h2: heading,
    h3: heading,
    h4: heading,
    h5: heading,
    h6: { ...heading, color: theme.secondaryLabel },
    strong: { color: theme.label },
    em: { color: theme.label },
    link: { color: theme.link, underline: false },
    linkVariants: {
      [AGENT_LINK]: citation,
      [FILE_LINK]: citation,
    },
    list: { ...body, bulletColor: theme.secondaryLabel, markerColor: theme.secondaryLabel },
    blockquote: {
      ...body,
      color: theme.secondaryLabel,
      borderColor: theme.divider,
      backgroundColor: "transparent",
    },
    code: {
      fontSize: typeScale.mono.fontSize,
      fontFamily: typeScale.mono.fontFamily,
      color: theme.label,
      backgroundColor: "transparent",
      borderColor: "transparent",
    },
    codeBlock: {
      ...typeScale.code,
      fontWeight: String(typeScale.code.fontWeight),
      color: theme.label,
      backgroundColor: theme.groupedCard,
      borderWidth: 0,
      borderRadius: radii.code,
      padding: space.slot,
      syntaxColors: {
        keyword: scopes.purple.contentSecondary,
        string: scopes.green.contentSecondary,
        number: scopes.teal.contentSecondary,
        constant: scopes.teal.contentSecondary,
        comment: theme.secondaryLabel,
        function: scopes.blue.contentSecondary,
        type: scopes.blue.contentSecondary,
        variable: scopes.orange.contentSecondary,
        property: scopes.blue.contentSecondary,
        tag: scopes.purple.contentSecondary,
        attribute: scopes.blue.contentSecondary,
      },
    },
    taskList: {
      checkedColor: theme.selectedAccent,
      checkmarkColor: theme.inkOnSolid,
      borderColor: theme.tertiaryLabel,
    },
    math: {
      color: theme.label,
      backgroundColor: theme.translucentCard,
      padding: space.control,
    },
    inlineMath: { color: theme.label },
    highlight: { backgroundColor: theme.translucentCard },
    thematicBreak: { color: theme.divider },
    table: {
      ...typeScale.content,
      ...prose,
      fontWeight: String(typeScale.content.fontWeight),
      color: theme.label,
      borderColor: theme.divider,
      borderRadius: radii.code,
      headerBackgroundColor: theme.groupedCard,
      headerTextColor: theme.secondaryLabel,
      rowEvenBackgroundColor: theme.groupedCard,
      rowOddBackgroundColor: theme.groupedCard,
    },
  };
}
