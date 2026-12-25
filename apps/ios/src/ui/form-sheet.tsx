import { router } from "expo-router";
import {
  background,
  listSectionSpacing,
  listSectionMargins,
  navigationBarTitleDisplayMode,
  navigationTitle,
  scrollContentBackground,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import type { Theme } from "./theme.ts";
import { space } from "./theme.ts";

export const firstSectionMargin = listSectionMargins({ edges: "top", length: space.control });

export function formModifiers(title: string, theme: Theme) {
  return [
    navigationTitle(title),
    navigationBarTitleDisplayMode("inline"),
    listSectionSpacing(space.gutter),
    tint(theme.link),
    scrollContentBackground("hidden"),
    background(theme.groupedPage),
  ];
}

export function closeSheet(): void {
  if (router.canGoBack()) {
    router.back();

    return;
  }

  router.replace("/");
}
