import { Keyboard } from "react-native";
import { router } from "expo-router";
import { useTabTrigger } from "expo-router/ui";
import { INBOX_TABS } from "./inbox-navigation.ts";

function readStringProperty(value: unknown, property: string): string | undefined {
  if (typeof value !== "object" || value === null || !(property in value)) return undefined;
  const candidate: unknown = Object.getOwnPropertyDescriptor(value, property)?.value;

  return typeof candidate === "string" ? candidate : undefined;
}

function readActiveTabRoute(route: unknown): {
  readonly key: string | undefined;
  readonly primary: boolean;
} {
  const routeKey = readStringProperty(route, "key");
  if (typeof route !== "object" || route === null || !("state" in route)) {
    return { key: routeKey, primary: true };
  }
  const nested: unknown = Object.getOwnPropertyDescriptor(route, "state")?.value;
  if (typeof nested !== "object" || nested === null) return { key: routeKey, primary: true };
  const routes: unknown = Object.getOwnPropertyDescriptor(nested, "routes")?.value;
  const index: unknown = Object.getOwnPropertyDescriptor(nested, "index")?.value;

  if (Array.isArray(routes) && typeof index === "number") {
    const nestedKey = readStringProperty(routes[index], "key");

    return {
      key: nestedKey ?? routeKey,
      primary: index === 0,
    };
  }

  return { key: routeKey, primary: true };
}

/** Selects a primary page; reselecting the focused tab pops its secondary page. */
export function useInboxTabNavigation() {
  const tabs = useTabTrigger({ name: "home" });
  const focusedTabIndex = INBOX_TABS.findIndex(
    (tab) => tabs.getTrigger(tab.name)?.isFocused === true,
  );
  const searchFocused = tabs.getTrigger("search")?.isFocused === true;
  const current = Math.max(0, focusedTabIndex);
  const activeTabName = searchFocused ? "search" : (INBOX_TABS[current]?.name ?? "home");
  const active = readActiveTabRoute(tabs.getTrigger(activeTabName)?.route);

  const select = (index: number) => {
    const tab = INBOX_TABS[index];
    if (tab === undefined) return;
    Keyboard.dismiss();
    if (tabs.getTrigger(tab.name)?.isFocused === true) {
      router.dismissTo(tab.href);
      return;
    }
    const destinationIndex: unknown = tabs.getTrigger(tab.name)?.route?.state?.index;
    tabs.switchTab(tab.name, {
      resetOnFocus: typeof destinationIndex === "number" && destinationIndex > 0,
    });
  };

  return {
    current,
    primary: active.primary,
    activeRouteKey: active.key,
    select,
  };
}
