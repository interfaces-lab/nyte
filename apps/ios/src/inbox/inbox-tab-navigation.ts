import { router } from "expo-router";
import { useTabTrigger } from "expo-router/ui";
import { INBOX_TABS } from "./inbox-navigation.ts";

/** Selects a primary page; reselecting the focused tab pops its secondary page. */
export function useInboxTabNavigation() {
  const tabs = useTabTrigger({ name: "home" });
  const current = Math.max(
    0,
    INBOX_TABS.findIndex((tab) => tabs.getTrigger(tab.name)?.isFocused === true),
  );
  const activeIndex: unknown = tabs.getTrigger(INBOX_TABS[current]?.name ?? "home")?.route?.state
    ?.index;

  const select = (index: number) => {
    const tab = INBOX_TABS[index];
    if (tab === undefined) return;
    if (tabs.getTrigger(tab.name)?.isFocused === true) {
      router.dismissTo(tab.href);
      return;
    }
    const destinationIndex: unknown = tabs.getTrigger(tab.name)?.route?.state?.index;
    tabs.switchTab(tab.name, {
      resetOnFocus: typeof destinationIndex === "number" && destinationIndex > 0,
    });
  };

  return { current, primary: typeof activeIndex !== "number" || activeIndex === 0, select };
}
