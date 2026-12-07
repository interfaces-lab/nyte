import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useIsFocused } from "expo-router";
import { TabList, TabSlot, TabTrigger, Tabs } from "expo-router/ui";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { useDrawer } from "../ui/drawer.tsx";
import { ViewportBottomOffset } from "../ui/layout.tsx";
import { INBOX_TABS } from "./inbox-navigation.ts";
import { HomeDrawer } from "./home-sidebar.tsx";
import { useInboxTabNavigation } from "./inbox-tab-navigation.ts";
import { HomeTray, TRAY_HEIGHT } from "./home-tray.tsx";
import type { HomeSection } from "./home-tray.tsx";

const SECTIONS: readonly HomeSection[] = INBOX_TABS.map((tab) => tab.section);

/**
 * The app's primary sections: Home, Chats, and Projects, picked with the tray at the bottom of every screen.
 * The viewport ends above the tray. Detail pages keep the same footer, and reselecting a tab
 * returns to its primary route. Composer geometry also knows the reserved window space.
 */
export function InboxTabs() {
  const focused = useIsFocused();

  return (
    <Tabs style={frame.fill}>
      <HomeDrawer>
        <AboveTray>
          <TabSlot style={frame.fill} />
        </AboveTray>
        <BottomTray focused={focused} />
      </HomeDrawer>
      <TabList style={frame.hidden}>
        {INBOX_TABS.map((tab) => (
          <TabTrigger key={tab.name} name={tab.name} href={tab.href} />
        ))}
        <TabTrigger name="search" href="/search" />
      </TabList>
    </Tabs>
  );
}

function AboveTray({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();

  const reserved = insets.bottom + TRAY_HEIGHT;

  return (
    <View style={[frame.viewport, { marginBottom: reserved }]}>
      <ViewportBottomOffset value={reserved}>
        <SafeAreaInsetsContext value={{ ...insets, bottom: 0 }}>{children}</SafeAreaInsetsContext>
      </ViewportBottomOffset>
    </View>
  );
}

function BottomTray({ focused }: { focused: boolean }) {
  const bottom = useSafeAreaInsets().bottom;
  const navigation = useInboxTabNavigation();
  const drawer = useDrawer();

  return (
    <View style={[frame.tray, { height: TRAY_HEIGHT + bottom, paddingBottom: bottom }]}>
      <HomeTray
        sections={SECTIONS}
        selected={navigation.current}
        active={focused && drawer?.open !== true}
        onOpenSidebar={navigation.primary ? drawer?.show : undefined}
        onRequest={navigation.select}
      />
    </View>
  );
}

const frame = StyleSheet.create({
  fill: { flex: 1 },
  viewport: { flex: 1, overflow: "hidden" },
  hidden: { display: "none" },
  tray: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: "center",
  },
});
