import type { LinkVariantStyle, MarkdownStyle } from "react-native-enriched-markdown";
import { platformScopes } from "@nyte-ai/ui/platform-colors";
import { space, radii, sizes, typeScale } from "../ui/theme.ts";
import type { ColorScheme, Theme } from "../ui/theme.ts";
import { FILE_LINK, exactFileLink } from "./link-targets.ts";

export type TranscriptFont = "system" | "monospaced";

const AGENT_LINK = "^agent:.";

/** The ink of a Markdown block's prose: the label colour, or secondary for muted text such as thoughts. */
export type MarkdownInk = "label" | "secondaryLabel";

/** The file links of one Markdown block that look different from the rest. */
export interface MarkedLinks {
  /** The link whose file is downloading, dimmed until it opens. */
  readonly busy?: string | undefined;
  /** Links to skill files, drawn as skill pills. */
  readonly skills?: readonly string[];
}

/**
 * The transcript's Markdown look in `theme`, with prose in the chosen transcript font and `ink`,
 * and the busy and skill links in `marked` set apart.
 */
export function markdownStyle(
  theme: Theme,
  transcriptFont: TranscriptFont,
  colorScheme: ColorScheme,
  ink: MarkdownInk = "label",
  marked: MarkedLinks = {},
): MarkdownStyle {
  const mono = transcriptFont === "monospaced";
  const scopes = platformScopes[colorScheme];

  const bodyRole = mono ? typeScale.monoReading : typeScale.reading;
  const headingRole = mono ? typeScale.monoTitle : typeScale.title;
  const h1Role = mono ? typeScale.monoSheetTitle : typeScale.sheetTitle;
  const h2Role = mono ? typeScale.monoSheetTitle : typeScale.readingSection;
  const h3Role = mono ? typeScale.monoTitle : typeScale.readingSubsection;
  const tableRole = mono ? typeScale.code : typeScale.content;

  const body = {
    ...bodyRole,
    fontWeight: String(bodyRole.fontWeight),
    color: theme[ink],
  };

  const block = { marginTop: 0, marginBottom: space.slot };

  const heading = {
    ...headingRole,
    fontWeight: String(headingRole.fontWeight),
    color: theme[ink],
    marginTop: space.control,
    marginBottom: space.control,
  };

  const citation = {
    color: theme.link,
    backgroundColor: theme.opaqueCard,
    underline: false,
    pill: { borderRadius: radii.capsule, paddingHorizontal: 6, paddingVertical: 1 },
  };

  const skill = { ...citation, color: theme.warningInk };

  const variants: Record<string, LinkVariantStyle> = {
    [AGENT_LINK]: citation,
    [FILE_LINK]: citation,
  };

  for (const url of marked.skills ?? []) variants[exactFileLink(url)] = skill;

  if (marked.busy !== undefined) {
    const busy = exactFileLink(marked.busy);

    variants[busy] = { ...(variants[busy] ?? citation), color: theme.tertiaryLabel };
  }

  return {
    paragraph: { ...body, ...block },
    h1: { ...heading, ...h1Role, fontWeight: String(h1Role.fontWeight) },
    h2: { ...heading, ...h2Role, fontWeight: String(h2Role.fontWeight) },
    h3: { ...heading, ...h3Role, fontWeight: String(h3Role.fontWeight) },
    h4: heading,
    h5: heading,
    h6: { ...heading, color: theme.secondaryLabel },
    strong: { color: theme[ink] },
    em: { color: theme[ink] },
    link: { color: theme.link, underline: false },
    linkVariants: variants,
    list: {
      ...body,
      ...block,
      bulletColor: theme.secondaryLabel,
      markerColor: theme.secondaryLabel,
      gapWidth: space.control,
      marginLeft: space.gutter,
      itemSpacing: space.tight,
    },
    blockquote: {
      ...body,
      ...block,
      gapWidth: space.slot,
      color: theme.secondaryLabel,
      borderColor: theme.divider,
      backgroundColor: "transparent",
    },
    code: {
      fontSize: mono ? typeScale.monoReading.fontSize : typeScale.mono.fontSize,
      fontFamily: typeScale.mono.fontFamily,
      color: theme.label,
      backgroundColor: theme.buttonFill,
      borderColor: "transparent",
    },
    codeBlock: {
      ...typeScale.code,
      fontWeight: String(typeScale.code.fontWeight),
      color: theme.label,
      backgroundColor: theme.buttonFill,
      borderWidth: sizes.hairline,
      borderColor: theme.divider,
      borderRadius: radii.code,
      padding: space.slot,
      ...block,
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
      ...block,
    },
    inlineMath: { color: theme.label },
    highlight: { backgroundColor: theme.translucentCard },
    thematicBreak: { color: theme.divider, marginTop: space.control, marginBottom: space.slot },
    table: {
      ...tableRole,
      fontWeight: String(tableRole.fontWeight),
      color: theme.label,
      ...block,
      cellPaddingHorizontal: space.slot,
      cellPaddingVertical: space.control,
      borderColor: theme.divider,
      borderRadius: radii.code,
      headerBackgroundColor: theme.opaqueCard,
      headerTextColor: theme.secondaryLabel,
      rowEvenBackgroundColor: theme.opaqueCard,
      rowOddBackgroundColor: theme.opaqueCard,
    },
  };
}
