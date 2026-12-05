import type { MarkdownStyle } from "react-native-enriched-markdown";
import { platformScopes } from "@nyte-ai/ui/platform-colors";
import { space, radii, MONOSPACE_FONT, typeScale } from "../ui/theme.ts";
import type { ColorScheme, Theme } from "../ui/theme.ts";
import { FILE_LINK, busyFileLink } from "./link-targets.ts";

export type TranscriptFont = "system" | "monospaced";

const AGENT_LINK = "^agent:.";

/** The ink of a Markdown block's prose: the label colour, or secondary for muted text such as thoughts. */
export type MarkdownInk = "label" | "secondaryLabel";

/**
 * The transcript's Markdown look in `theme`, with prose in the chosen transcript font and `ink`.
 * The file link `busyLink` is dimmed while its file downloads.
 */
export function markdownStyle(
  theme: Theme,
  transcriptFont: TranscriptFont,
  colorScheme: ColorScheme,
  ink: MarkdownInk = "label",
  busyLink?: string,
): MarkdownStyle {
  const prose = transcriptFont === "monospaced" ? { fontFamily: MONOSPACE_FONT } : undefined;
  const scopes = platformScopes[colorScheme];

  const body = {
    ...typeScale.body,
    ...prose,
    fontWeight: String(typeScale.body.fontWeight),
    color: theme[ink],
  };

  const heading = {
    ...typeScale.title,
    fontWeight: String(typeScale.title.fontWeight),
    color: theme[ink],
  };

  const citation = {
    color: theme.link,
    backgroundColor: theme.opaqueCard,
    underline: false,
    pill: { borderRadius: radii.capsule, paddingHorizontal: 6, paddingVertical: 1 },
  };

  return {
    paragraph: body,
    h1: {
      ...typeScale.sheetTitle,
      fontWeight: String(typeScale.sheetTitle.fontWeight),
      color: theme[ink],
    },
    h2: heading,
    h3: heading,
    h4: heading,
    h5: heading,
    h6: { ...heading, color: theme.secondaryLabel },
    strong: { color: theme[ink] },
    em: { color: theme[ink] },
    link: { color: theme.link, underline: false },
    linkVariants: {
      [AGENT_LINK]: citation,
      [FILE_LINK]: citation,
      ...(busyLink === undefined
        ? {}
        : { [busyFileLink(busyLink)]: { ...citation, color: theme.tertiaryLabel } }),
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
      backgroundColor: theme.opaqueCard,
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
      headerBackgroundColor: theme.opaqueCard,
      headerTextColor: theme.secondaryLabel,
      rowEvenBackgroundColor: theme.opaqueCard,
      rowOddBackgroundColor: theme.opaqueCard,
    },
  };
}
