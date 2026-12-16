import { StyleSheet, View, useColorScheme } from "react-native";
import { EnrichedMarkdownText } from "react-native-enriched-markdown";
import { setStringAsync } from "expo-clipboard";
import { css, html } from "react-strict-dom";
import { Loader } from "../ui/loader.tsx";
import { useTheme, typeScale, iconSizes, space, textStyles, textTones } from "../ui/theme.ts";
import { useTranscriptFont } from "../settings/preferences.ts";
import { markdownStyle } from "./markdown-style.ts";
import type { MarkdownInk } from "./markdown-style.ts";
import { useReplyImages } from "./reply-image.tsx";
import { fileName } from "./link-targets.ts";
import { useReplyLinks } from "./reply-links.tsx";
import remend, { isWithinCodeBlock, isWithinMathBlock } from "remend";

export function Markdown(props: {
  text: string;
  streaming?: boolean;
  copyMessage?: boolean;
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
  const images = useReplyImages();
  const markdown = streaming ? streamingMarkdown(text) : text;
  const hasImages = text.includes("![");
  const style = markdownStyle(theme, transcriptFont.value, scheme, ink, links.loading?.url);

  const minHeight =
    transcriptFont.value === "monospaced"
      ? typeScale.monoReading.lineHeight
      : typeScale.reading.lineHeight;

  return (
    <View style={[frame.root, { minHeight }]}>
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
                  onPress: () => void setStringAsync(text),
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
        containerStyle={frame.markdown}
        linkContextMenuItems={links.menus}
        onLinkPress={({ url }) => links.open(url)}
        renderers={hasImages ? images.renderers : undefined}
        resolveImageSource={hasImages ? images.resolveSource : undefined}
        onImagePress={images.press}
      />
      {images.viewer}
      {links.loading === undefined ? null : (
        <html.div role="status" style={styles.loading}>
          <Loader size={iconSizes.status} color={theme.secondaryLabel} />
          <html.span style={[textStyles.meta, textTones.secondaryLabel, styles.loadingText]}>
            {`Loading ${fileName(links.loading.path)}\u2026`}
          </html.span>
        </html.div>
      )}
    </View>
  );
}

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

const frame = StyleSheet.create({
  root: { width: "100%" },
  markdown: { width: "100%", flexShrink: 1, minWidth: 0 },
});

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
