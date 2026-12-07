import { useState } from "react";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { TabList, TabSlot, TabTrigger, Tabs, useTabTrigger } from "expo-router/ui";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { HomeDrawer } from "./home-sidebar.tsx";
import { HomeTray, TRAY_HEIGHT } from "./home-tray.tsx";
import type { HomeSection } from "./home-tray.tsx";

const TABS = [
  {
    name: "home",
    href: "/",
    section: { label: "Home", icon: "house", chosenIcon: "house.fill" },
  },
  {
    name: "agents",
    href: "/agents",
    section: {
      label: "Chats",
      icon: "bubble.left.and.bubble.right",
      chosenIcon: "bubble.left.and.bubble.right.fill",
    },
  },
  {
    name: "search",
    href: "/search",
    section: { label: "Search", icon: "magnifyingglass", chosenIcon: "magnifyingglass" },
  },
] as const satisfies readonly {
  name: string;
  href: string;
  section: HomeSection;
}[];

const SECTIONS: readonly HomeSection[] = TABS.map((tab) => tab.section);

/**
 * The app's sections: Home, Chats and Search, picked with the tray at the bottom of every screen.
 * The tray is part of the layout: a chat pushes inside the section it was opened from and the tray
 * stays put under it. Every page's safe area ends above the tray, so a composer, New Agent's or a
 * chat's, sits on top of it and rides the keyboard over it.
 */
export function InboxTabs() {
  return (
    <HomeDrawer>
      <Tabs style={frame.fill}>
        <AboveTray>
          <TabSlot style={frame.fill} />
        </AboveTray>
        <BottomTray />
        <TabList style={frame.hidden}>
          {TABS.map((tab) => (
            <TabTrigger key={tab.name} name={tab.name} href={tab.href} />
          ))}
        </TabList>
      </Tabs>
    </HomeDrawer>
  );
}

function AboveTray({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();

  return (
    <SafeAreaInsetsContext value={{ ...insets, bottom: insets.bottom + TRAY_HEIGHT }}>
      {children}
    </SafeAreaInsetsContext>
  );
}

function BottomTray() {
  const bottom = useSafeAreaInsets().bottom;
  const tabs = useTabTrigger({ name: "home" });
  const current = Math.max(
    0,
    TABS.findIndex((tab) => tabs.getTrigger(tab.name)?.isFocused === true),
  );

  const [asked, setAsked] = useState(current);
  const [epoch, setEpoch] = useState(0);

  if (asked !== current) {
    setAsked(current);
    setEpoch(epoch + 1);
  }

  return (
    <View style={[frame.tray, { height: TRAY_HEIGHT + bottom, paddingBottom: bottom }]}>
      <HomeTray
        key={epoch}
        sections={SECTIONS}
        initial={current}
        onRequest={(index) => {
          const tab = TABS[index];

          if (tab === undefined) return;
          setAsked(index);
          tabs.switchTab(tab.name, {});
        }}
      />
    </View>
  );
}

const frame = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: "none" },
  tray: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: "center",
  },
});
