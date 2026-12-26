import { StyleSheet, View } from "react-native";
import { ScrollEdgeView } from "../../modules/nyte-native/src/scroll-edge.ts";
import { useReduceTransparency } from "../ui/glass.tsx";
import { useScreenInsets } from "../ui/layout.tsx";
import { sizes, space, useTheme } from "../ui/theme.ts";

export function GroupedEdge() {
  const { groupedPage } = useTheme();
  const opaque = useReduceTransparency();
  const { bottom } = useScreenInsets();
  const height = Math.max(sizes.target, bottom + space.section);

  if (opaque) {
    return (
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.edge, { height: bottom, backgroundColor: groupedPage }]}
      />
    );
  }

  return (
    <ScrollEdgeView
      edge="bottom"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.edge, { height }]}
    />
  );
}

const styles = StyleSheet.create({
  edge: { position: "absolute", left: 0, right: 0, bottom: 0 },
});
