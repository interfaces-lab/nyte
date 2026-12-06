import { useState } from "react";
import { View, useColorScheme } from "react-native";
import { EnrichedMarkdownText } from "react-native-enriched-markdown";
import remend from "remend";
import { setStringAsync } from "expo-clipboard";
import { css, html } from "react-strict-dom";
import { Loader } from "../ui/loader.tsx";
import { useTheme, typeScale, iconSizes, space, textStyles, textTones } from "../ui/theme.ts";
import { useTranscriptFont } from "../settings/preferences.ts";
import { markdownStyle } from "./markdown-style.ts";
import type { MarkdownInk } from "./markdown-style.ts";
import { useReplyImages } from "./reply-image.tsx";
import { fileName, useReplyLinks } from "./reply-links.tsx";

export function Markdown({
  text,
  streaming = false,
  copyMessage = false,
  ink = "label",
}: {
  text: string;
  streaming?: boolean;
  copyMessage?: boolean;
  ink?: MarkdownInk;
}) {
  const theme = useTheme();
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const transcriptFont = useTranscriptFont();
  const links = useReplyLinks();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const images = useReplyImages();
  const style = markdownStyle(theme, transcriptFont.value, scheme, ink, links.loading?.url);

  return (
    <View
      style={{ width: "100%", minHeight: typeScale.reading.lineHeight }}
      onLayout={(event) => setMeasuredWidth(Math.max(0, event.nativeEvent.layout.width))}
    >
      {measuredWidth > 0 ? (
        <EnrichedMarkdownText
          markdown={streaming ? remend(text) : text}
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
                ]
              : undefined
          }
          containerStyle={{ width: measuredWidth }}
          linkContextMenuItems={links.menus}
          onLinkPress={({ url }) => links.open(url)}
          renderers={images.renderers}
          resolveImageSource={images.resolveSource}
          onImagePress={images.press}
        />
      ) : null}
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
