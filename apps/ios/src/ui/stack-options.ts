import type { Theme } from "./theme.ts";
import { typeScale } from "./theme.ts";

export function stackScreenOptions(theme: Theme) {
  return {
    title: "",
    gestureEnabled: true,
    headerTransparent: true,
    scrollEdgeEffects: { top: "soft", bottom: "hidden" },
    headerShadowVisible: false,
    headerLargeTitle: false,
    headerLargeTitleShadowVisible: false,
    headerBackButtonDisplayMode: "minimal",
    headerTintColor: theme.label,
    headerTitleStyle: {
      color: theme.label,
      fontSize: typeScale.title.fontSize,
      fontWeight: "600",
    },
    headerStyle: { backgroundColor: "transparent" },
    contentStyle: { backgroundColor: theme.paper },
  } as const;
}
