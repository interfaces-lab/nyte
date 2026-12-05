import { StyleSheet, View } from "react-native";
import { css, html } from "react-strict-dom";
import { formatDuration } from "../media/videos.ts";
import { Glyph } from "../ui/glyph.tsx";
import { useTheme, space, radii, textStyles, textTones } from "../ui/theme.ts";

/**
 * How long a library video runs, in the bottom corner of its grid cell or tray tile, as Photos
 * marks one. The cell's own label speaks the duration, so VoiceOver skips the badge.
 */
export function VideoBadge({ seconds }: { seconds: number }) {
  const theme = useTheme();

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[frame.badge, { backgroundColor: theme.mediaControl }]}
    >
      <Glyph name="video.fill" size="chip" tone="inkOnSolid" />
      <html.span style={[textStyles.meta, textTones.inkOnSolid, styles.time]}>
        {formatDuration(seconds)}
      </html.span>
    </View>
  );
}

const frame = StyleSheet.create({
  badge: {
    position: "absolute",
    start: space.glyphLabel,
    bottom: space.glyphLabel,
    flexDirection: "row",
    alignItems: "center",
    gap: space.tight,
    paddingHorizontal: space.glyphLabel,
    borderRadius: radii.capsule,
  },
});

const styles = css.create({
  time: { fontVariant: "tabular-nums" },
});
