import { StyleSheet, View } from "react-native";
import { SvgXml } from "react-native-svg";
import glyphs from "../../build/completion-icons.json";
import { providerPlates, providerTile } from "./theme.ts";
import type { ProviderMark, ProviderTileSize } from "./theme.ts";

const MARKS = new Map<string, ProviderMark>(
  Object.entries({
    anthropic: "claude",
    "claude-agent": "claude",
    "claude-code": "claude",
    "codex-cli": "codex",
    openai: "codex",
    "openai-codex": "codex",
  }),
);

export function ProviderTile({
  provider,
  size = "list",
}: {
  provider: string | undefined;
  size?: ProviderTileSize;
}) {
  const metrics = providerTile[size];
  const mark = MARKS.get(provider ?? "") ?? "agent";
  const plate = providerPlates[mark];

  return (
    <View
      style={[
        styles.tile,
        {
          width: metrics.size,
          height: metrics.size,
          borderRadius: metrics.radius,
          backgroundColor: plate.plate,
        },
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <SvgXml
        xml={glyphs[mark]}
        color={plate.ink}
        width={metrics.glyph}
        height={metrics.glyph}
        accessible={false}
        pointerEvents="none"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    borderCurve: "continuous",
  },
});
