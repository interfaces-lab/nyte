import { use } from "react";
import { Keyboard } from "react-native";
import { router } from "expo-router";
import { useTabTrigger } from "expo-router/ui";
import { PaneContext } from "../workspace/pane.ts";
import { INBOX_TABS } from "./inbox-navigation.ts";

/** Reselecting a tab pops its detail. Switching to another tab opens its primary page. */
export function useInboxTabNavigation() {
  const tabs = useTabTrigger({ name: INBOX_TABS[0].name });
  const current = Math.max(
    0,
    INBOX_TABS.findIndex((tab) => tabs.getTrigger(tab.name)?.isFocused),
  );
  const tab = INBOX_TABS[current];
  const search = tabs.getTrigger("search");
  const route = (search?.isFocused ? search : tabs.getTrigger(tab.name))?.route;
  const stack = route?.state;
  const index = stack?.index ?? 0;
  const newHref = use(PaneContext)?.kind === "sidebar" ? "/new" : tab.newHref;

  return {
    current,
    primary: index === 0,
    activeRouteKey: stack?.routes[index]?.key ?? route?.key,
    newHref,
    select(next: number) {
      Keyboard.dismiss();
      const destination = INBOX_TABS[next];
      const trigger = tabs.getTrigger(destination.name);
      if (trigger?.isFocused) {
        if (index > 0) router.dismissTo(destination.href);
        return;
      }
      tabs.switchTab(destination.name, { resetOnFocus: (trigger?.route?.state?.index ?? 0) > 0 });
    },
  };
}
