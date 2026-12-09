import { useState } from "react";
import type { ReactNode } from "react";
import { Keyboard, StyleSheet, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { TabList, TabSlot, TabTrigger, Tabs } from "expo-router/ui";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { INBOX_WINDOW } from "../activity/attention.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { useSessions, warmChat } from "../computers/live.ts";
import { useProjects } from "../composer/projects.ts";
import { inboxRecord } from "../store/records.ts";
import { useDrawer } from "../ui/drawer.tsx";
import { haptic } from "../ui/haptics.ts";
import { BottomChrome } from "../ui/layout.tsx";
import { space, useTheme } from "../ui/theme.ts";
import { SidebarActiveKey, useShown } from "../workspace/pane.ts";
import { INBOX_TABS } from "./inbox-navigation.ts";
import { HomeDrawer } from "./home-sidebar.tsx";
import { useInboxTabNavigation } from "./inbox-tab-navigation.ts";
import { HomeTray, TRAY_HEIGHT, TRAY_SLOT } from "./home-tray.tsx";
import type { HomeSection } from "./home-tray.tsx";
import { buildTabContextItems } from "./tab-context-items.ts";
import type { TabContextItem } from "./tab-context-items.ts";
import { TabContextMenu } from "./tab-context-menu.tsx";
import type { TabContextAnchor } from "./tab-context-menu.tsx";

const SECTIONS: readonly HomeSection[] = INBOX_TABS.map((tab) => tab.section);

/**
 * The app's primary sections: Home, Chats, and Projects, picked with the tray at the bottom of
 * every screen. The tab viewport sits in a flex column above the tray without poisoning
 * `SafeAreaInsetsContext`, so native sheets and `OverKeyboardView` surfaces still receive the real
 * physical bottom safe area while screens read `useScreenInsets()` for their local inset.
 */
export function InboxTabs() {
  const shown = useShown();

  return (
    <Tabs style={frame.fill}>
      <HomeDrawer>
        <InboxTabsFrame shown={shown} />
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

function InboxTabsFrame({ shown }: { shown: boolean }) {
  const bottom = useSafeAreaInsets().bottom;
  const { width: windowWidth } = useWindowDimensions();
  const navigation = useInboxTabNavigation();
  const drawer = useDrawer();
  const { client, store } = useHost();
  const [contextAnchor, setContextAnchor] = useState<TabContextAnchor>();
  const [openedAt, setOpenedAt] = useState(() => Date.now());
  const sessionList = useSessions(client, {
    parents: INBOX_WINDOW.parents,
    limit: INBOX_WINDOW.limit,
  });
  const folders = useProjects();
  const fresh = sessionList?.freshness.kind === "fresh";
  const hostStatus = useHostStatus(fresh).status;
  const live = hostStatus.kind === "live" || hostStatus.kind === "syncing";
  const saved = inboxRecord.read(store.records);
  const sessions = sessionList?.sessions ?? saved?.value.sessions ?? [];
  const workspaces = folders.kind === "ready" ? folders.workspaces : [];

  const activeAnchor = shown && drawer?.open !== true ? contextAnchor : undefined;

  const contextItems =
    activeAnchor === undefined
      ? []
      : buildTabContextItems({
          tab: activeAnchor.tab,
          sessions,
          workspaces,
          now: openedAt,
          stale: !live,
        });

  const handleLongPress = (index: number) => {
    const tab = INBOX_TABS[index];

    if (tab === undefined) return;
    const now = Date.now();
    const trayWidth = TRAY_SLOT * SECTIONS.length;
    const centerX = (windowWidth - trayWidth) / 2 + (index + 0.5) * TRAY_SLOT;
    const items = buildTabContextItems({
      tab: tab.name,
      sessions,
      workspaces,
      now,
      stale: !live,
    });

    for (const item of items) {
      if (item.target.kind === "chat") warmChat(client, item.target.sessionId);
    }

    setOpenedAt(now);
    setContextAnchor({ tab: tab.name, label: tab.section.label, centerX });
  };

  const handleSelectItem = (item: TabContextItem) => {
    haptic("selection");
    setContextAnchor(undefined);
    Keyboard.dismiss();

    if (item.target.kind === "chat") {
      warmChat(client, item.target.sessionId);
      router.push(`/chat/${item.target.sessionId}`);

      return;
    }

    router.navigate({
      pathname: "/(projects)/project/[id]",
      params: { id: item.target.workspaceId },
    });
  };

  const handleSelectTab = (index: number) => {
    setContextAnchor(undefined);
    navigation.select(index);
  };

  return (
    <View style={frame.column}>
      <AboveTray activeRouteKey={navigation.activeRouteKey}>
        <TabSlot detachInactiveScreens={false} style={frame.fill} />
      </AboveTray>
      <BottomTray
        shown={shown}
        current={navigation.current}
        primary={navigation.primary}
        onLongPress={handleLongPress}
        select={handleSelectTab}
      />
      {activeAnchor === undefined ? null : (
        <View style={frame.contextOverlay} pointerEvents="box-none">
          <TabContextMenu
            key={activeAnchor.tab}
            anchor={activeAnchor}
            items={contextItems}
            bottomOffset={TRAY_HEIGHT + bottom + space.control}
            onSelect={handleSelectItem}
            onDismiss={() => setContextAnchor(undefined)}
          />
        </View>
      )}
    </View>
  );
}

function AboveTray({
  activeRouteKey,
  children,
}: {
  activeRouteKey: string | undefined;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const reserved = insets.bottom + TRAY_HEIGHT;

  return (
    <View style={frame.viewport}>
      <BottomChrome value={reserved}>
        <SidebarActiveKey value={activeRouteKey}>{children}</SidebarActiveKey>
      </BottomChrome>
    </View>
  );
}

function BottomTray({
  shown,
  current,
  primary,
  onLongPress,
  select,
}: {
  shown: boolean;
  current: number;
  primary: boolean;
  onLongPress: (index: number) => void;
  select: (index: number) => void;
}) {
  const theme = useTheme();
  const bottom = useSafeAreaInsets().bottom;
  const drawer = useDrawer();

  return (
    <View
      style={[
        frame.tray,
        {
          height: TRAY_HEIGHT + bottom,
          paddingBottom: bottom,
          backgroundColor: theme.paper,
        },
      ]}
    >
      <HomeTray
        sections={SECTIONS}
        selected={current}
        active={shown && drawer?.open !== true}
        onOpenSidebar={primary ? drawer?.show : undefined}
        onLongPress={onLongPress}
        onRequest={select}
      />
    </View>
  );
}

const frame = StyleSheet.create({
  fill: { flex: 1 },
  column: { flex: 1, flexDirection: "column" },
  viewport: { flex: 1 },
  hidden: { display: "none" },
  contextOverlay: { ...StyleSheet.absoluteFill, zIndex: 4 },
  tray: {
    justifyContent: "center",
    zIndex: 2,
  },
});
