import { StyleSheet, View } from "react-native";
import { css } from "react-strict-dom";
import { formatDuration } from "../media/videos.ts";
import { Glyph } from "../ui/glyph.tsx";
import { useTheme, space, radii, textTones } from "../ui/theme.ts";
import { Text } from "@nyte-ai/ui/text";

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
      <Text size="base" tone="secondary" tabular style={[textTones.inkOnSolid, styles.time]}>
        {formatDuration(seconds)}
      </Text>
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
