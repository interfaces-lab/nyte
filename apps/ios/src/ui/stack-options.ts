import type { Theme } from "./theme.ts";
import { typeScale } from "./theme.ts";

/**
 * What every native stack's bar looks like: transparent over a soft scroll edge, no title until a
 * screen sets one, and Back as a bare chevron. The root stack and each Inbox tab's stack share it.
 */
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
