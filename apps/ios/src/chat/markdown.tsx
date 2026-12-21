import { useState } from "react";
import { View, useColorScheme } from "react-native";
import { EnrichedMarkdownText } from "react-native-enriched-markdown";
import { setStringAsync } from "expo-clipboard";
import { css, html } from "react-strict-dom";
import { useReadingColumn } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { useTheme, typeScale, iconSizes, space } from "../ui/theme.ts";
import { useTranscriptFont } from "../settings/preferences.ts";
import { markdownStyle } from "./markdown-style.ts";
import type { MarkdownInk } from "./markdown-style.ts";
import { useReplyImages } from "./reply-image.tsx";
import { fileName } from "./link-targets.ts";
import { useReplyLinks } from "./reply-links.tsx";
import { skillLinks } from "./skill-links.ts";
import type { SkillLinks } from "./skill-links.ts";
import remend, { isWithinCodeBlock, isWithinMathBlock } from "remend";
import { Text } from "@nyte-ai/ui/text";

/**
 * Markdown drawn natively, in the person's transcript font and `ink`. While `streaming`, it closes
 * the tail's open emphasis and code marks so half-written text renders cleanly. Skill links show as
 * pills, and a file link dims while its file downloads. With `copyMessage`, the text's context menu
 * offers Copy Message, plus View Activity and Fork From Here when their handlers are given.
 */
export function Markdown(props: {
  text: string;
  streaming?: boolean;
  copyMessage?: boolean;
  /** What Copy Message copies, when `text` is a part of the message. */
  copyText?: string;
  onViewActivity?: (() => void) | undefined;
  onFork?: (() => void) | undefined;
  ink?: MarkdownInk;
}) {
  const { text, copyMessage, onViewActivity, onFork } = props;
  const streaming = props.streaming ?? false;
  const ink = props.ink ?? "label";
  const theme = useTheme();
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const transcriptFont = useTranscriptFont();
  const links = useReplyLinks();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const columnWidth = useReadingColumn().width - space.turn * 2;
  const width = measuredWidth > 0 ? measuredWidth : columnWidth;
  const images = useReplyImages();
  const markdown = streaming ? streamingMarkdown(text) : text;
  const hasImages = text.includes("![");
  const [skills, setSkills] = useState<SkillLinks>(NO_SKILLS);
  const style = markdownStyle(theme, transcriptFont.value, scheme, ink, {
    busy: links.loading?.url,
    skills: Object.keys(skills),
  });
  const skillPills = Object.fromEntries(
    Object.entries(skills).map(([url, name]) => [url, { label: name }]),
  );

  const minHeight =
    transcriptFont.value === "monospaced"
      ? typeScale.monoReading.lineHeight
      : typeScale.reading.lineHeight;

  return (
    <View
      style={{ width: "100%", minHeight }}
      onLayout={(event) => {
        if (event.nativeEvent.layout.width !== width) {
          setMeasuredWidth(event.nativeEvent.layout.width);
        }
      }}
    >
      <EnrichedMarkdownText
        markdown={markdown}
        markdownStyle={style}
        flavor="github"
        streamingAnimation={streaming}
        enableTaskListItemToggle={false}
        enableCodeBlockWrapToggle={false}
        selectable
        contextMenuItems={
          copyMessage && !streaming
            ? [
                {
                  text: "Copy Message",
                  icon: "doc.on.doc",
                  onPress: () => void setStringAsync(props.copyText ?? text),
                },
                ...(onViewActivity === undefined
                  ? []
                  : [{ text: "View Activity", icon: "list.bullet", onPress: onViewActivity }]),
                ...(onFork === undefined
                  ? []
                  : [{ text: "Fork From Here", icon: "arrow.branch", onPress: onFork }]),
              ]
            : undefined
        }
        containerStyle={{ width }}
        linkContextMenuItems={links.menus}
        linkPillContent={skillPills}
        onLinksChange={(found) => {
          const next = skillLinks(found);

          setSkills((current) =>
            JSON.stringify(current) === JSON.stringify(next) ? current : next,
          );
        }}
        onLinkPress={({ url }) => links.open(url)}
        renderers={hasImages ? images.renderers : undefined}
        resolveImageSource={hasImages ? images.resolveSource : undefined}
        onImagePress={images.press}
      />
      {images.viewer}
      {links.loading === undefined ? null : (
        <html.div role="status" style={styles.loading}>
          <Loader size={iconSizes.status} color={theme.secondaryLabel} />
          <Text size="base" tone="secondary" tabular style={styles.loadingText}>
            {`Loading ${fileName(links.loading.path)}\u2026`}
          </Text>
        </html.div>
      )}
    </View>
  );
}

const NO_SKILLS: SkillLinks = {};

const INLINE_REPAIR = { images: false, links: false, katex: false } as const;

function streamingMarkdown(text: string): string {
  const lf = text.lastIndexOf("\n\n");
  const crlf = text.includes("\r") ? text.lastIndexOf("\r\n\r\n") : -1;
  const start = crlf > lf ? crlf + 4 : lf >= 0 ? lf + 2 : 0;
  const tail = text.slice(start);
  if (!/[*_`~]/u.test(tail)) return text;

  const tailHasFence = tail.includes("```") || tail.includes("~~~") || tail.includes("$$");
  if (!tailHasFence) {
    const repaired = remend(tail, INLINE_REPAIR);
    if (repaired === tail) return text;

    const hasCodeFence = text.includes("```") || text.includes("~~~");
    const hasMathFence = text.includes("$$");
    if (hasCodeFence || hasMathFence) {
      const end = text.length - 1;
      if (
        (hasCodeFence && isWithinCodeBlock(text, end)) ||
        (hasMathFence && isWithinMathBlock(text, end))
      ) {
        return text;
      }
    }

    return text.slice(0, start) + repaired;
  }

  const hasCodeFence = text.includes("```") || text.includes("~~~");
  const hasMathFence = text.includes("$$");
  const end = text.length - 1;
  if (
    (hasCodeFence && isWithinCodeBlock(text, end)) ||
    (hasMathFence && isWithinMathBlock(text, end))
  ) {
    return text;
  }
  if (
    start > 0 &&
    ((hasCodeFence && isWithinCodeBlock(text, start)) ||
      (hasMathFence && isWithinMathBlock(text, start)))
  ) {
    return remend(text, INLINE_REPAIR);
  }

  const repaired = remend(tail, INLINE_REPAIR);
  return repaired === tail ? text : text.slice(0, start) + repaired;
}

const styles = css.create({
  loading: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    paddingTop: space.tight,
  },
  loadingText: { flexShrink: 1 },
});
