import { StyleSheet, View } from "react-native";
import { ScrollEdgeView } from "../../modules/nyte-native/src/scroll-edge.ts";
import { useReduceTransparency } from "./glass.tsx";
import { useScreenInsets } from "./layout.tsx";
import { sizes, space, useTheme } from "./theme.ts";

/** Soft progressive scroll edge at the bottom of a scrolling list behind the tray. */
export function BottomFade() {
  const { paper } = useTheme();
  const opaque = useReduceTransparency();
  const { bottom } = useScreenInsets();
  const height = Math.max(sizes.target, bottom + space.section);

  if (opaque) {
    return (
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.edge, { height, backgroundColor: paper }]}
      />
    );
  }

  return (
    <ScrollEdgeView
      edge="bottom"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.edge,
        {
          height,
          backgroundImage: `linear-gradient(180deg, ${paper}00 0%, ${paper}1F 42%, ${paper}4D 100%)`,
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  edge: { position: "absolute", left: 0, right: 0, bottom: 0 },
});
