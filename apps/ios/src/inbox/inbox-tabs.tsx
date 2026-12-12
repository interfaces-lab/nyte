import { use, useState } from "react";
import { Keyboard, StyleSheet, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { TabList, TabSlot, TabTrigger, Tabs } from "expo-router/ui";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { INBOX_WINDOW } from "../activity/attention.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { useSessions, warmChat } from "../computers/live.ts";
import { useProjects } from "../composer/projects.ts";
import { inboxRecord } from "../store/records.ts";
import { Drawer, useDrawer } from "../ui/drawer.tsx";
import { haptic } from "../ui/haptics.ts";
import { BottomChrome, PaneWidth } from "../ui/layout.tsx";
import { NoticeCard } from "../ui/notice-card.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { StatusLine } from "../ui/status-line.tsx";
import { sizes, space, useTheme } from "../ui/theme.ts";
import { SidebarActiveKey, useShown } from "../workspace/pane.ts";
import {
  clearChatNotificationPreview,
  dismissChatNotificationToast,
  useChatNotificationPreview,
} from "./chat-notification.ts";
import { CommandPullHost } from "./command-pull-view.tsx";
import { CHATS_TAB_INDEX, INBOX_TABS } from "./inbox-navigation.ts";
import { HomeSidebar } from "./home-sidebar.tsx";
import { openProject } from "./inbox-actions.ts";
import { useInboxTabNavigation } from "./inbox-tab-navigation.ts";
import { trayMenuCenter } from "./tray-geometry.ts";
import { HomeTray, TRAY_HEIGHT } from "./home-tray.tsx";
import { trayActivity } from "./sessions.ts";
import { buildTabContextItems } from "./tab-context-items.ts";
import type { TabContextItem } from "./tab-context-items.ts";
import { TabContextMenu } from "./tab-context-menu.tsx";

const TOAST_SHOWN_MS = 5000;

/**
 * The app's primary sections: Chats, Home, and Folders, picked with the tray at the bottom of
 * every screen. The tab viewport sits in a flex column above the tray without poisoning
 * `SafeAreaInsetsContext`, so native sheets and `OverKeyboardView` surfaces still receive the real
 * physical bottom safe area while screens read `useScreenInsets()` for their local inset.
 */
export function InboxTabs() {
  const shown = useShown();

  return (
    <Tabs style={frame.fill}>
      <Drawer panel={<HomeSidebar />}>
        <InboxTabsFrame shown={shown} />
      </Drawer>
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
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const reserved = insets.bottom + TRAY_HEIGHT;
  const { width: windowWidth } = useWindowDimensions();
  const paneWidth = use(PaneWidth) ?? windowWidth;
  const navigation = useInboxTabNavigation();
  const drawer = useDrawer();
  const { client, store } = useHost();
  const [menu, setMenu] = useState<{ index: number; openedAt: number }>();
  const preview = useChatNotificationPreview();
  const sessionList = useSessions(client, INBOX_WINDOW);
  const folders = useProjects();
  const fresh = sessionList?.freshness.kind === "fresh";
  const { status, copy } = useHostStatus(fresh);
  const live = status.kind === "live" || status.kind === "syncing";
  const top = copy.shown ? 0 : insets.top;
  const saved = sessionList?.sessions === undefined ? inboxRecord.read(store.records) : undefined;
  const sessions = sessionList?.sessions ?? saved?.value.sessions ?? [];
  const workspaces = folders.kind === "ready" ? folders.workspaces : [];

  const activity =
    preview.notification === undefined
      ? live && fresh
        ? trayActivity(sessions)
        : undefined
      : {
          status: preview.notification.status,
          waiting: preview.notification.status === "needsYou" ? 1 : 0,
        };
  const savedAt =
    sessionList?.freshness.kind === "stale" ? sessionList.freshness.since : saved?.savedAt;

  const activeToast =
    shown && !drawer?.open && preview.toastVisible ? preview.notification : undefined;

  const menuTab = menu && shown && drawer?.open !== true ? INBOX_TABS[menu.index] : undefined;
  const handleLongPress = (index: number) => {
    Keyboard.dismiss();
    setMenu({ index, openedAt: Date.now() });
  };

  const handleSelectItem = (item: TabContextItem) => {
    haptic("selection");
    setMenu(undefined);
    if (item.target.kind === "chat") {
      Keyboard.dismiss();
      warmChat(client, item.target.sessionId);
      router.push(`/chat/${item.target.sessionId}`);

      return;
    }

    openProject(item.target.workspaceId);
  };

  const handleSelectTab = (index: number) => {
    setMenu(undefined);
    if (index === CHATS_TAB_INDEX && preview.notification !== undefined) {
      clearChatNotificationPreview();
    }
    navigation.select(index);
  };

  return (
    <View style={frame.column}>
      <StatusLine
        copy={copy}
        topBleed={insets.top}
        savedAt={
          !live &&
          navigation.current === CHATS_TAB_INDEX &&
          navigation.primary &&
          sessions.length > 0
            ? savedAt
            : undefined
        }
      />
      <View style={frame.fill}>
        <BottomChrome value={reserved}>
          <SidebarActiveKey value={navigation.activeRouteKey}>
            <CommandPullHost top={top}>
              <TabSlot detachInactiveScreens={false} style={frame.fill} />
            </CommandPullHost>
            {activeToast === undefined ? null : (
              <View
                pointerEvents="box-none"
                style={[
                  frame.toastHost,
                  {
                    top: top + sizes.target + space.slot,
                    left: space.gutter + insets.left,
                    right: space.gutter + insets.right,
                  },
                ]}
              >
                <NoticeCard
                  key={activeToast.id}
                  edge="top"
                  leading={<StatusGlyph status={activeToast.status} size="activity" />}
                  title={activeToast.title}
                  body={activeToast.body}
                  shownFor={TOAST_SHOWN_MS}
                  accessibilityHint="Opens Chats"
                  onPress={() => handleSelectTab(CHATS_TAB_INDEX)}
                  onDismissed={dismissChatNotificationToast}
                />
              </View>
            )}
          </SidebarActiveKey>
        </BottomChrome>
      </View>
      <View
        style={[
          frame.tray,
          { height: reserved, paddingBottom: insets.bottom, backgroundColor: theme.paper },
        ]}
      >
        <HomeTray
          selected={navigation.current}
          active={shown && !menuTab && !drawer?.open}
          onOpenSidebar={navigation.primary ? drawer?.show : undefined}
          activity={activity}
          onLongPress={handleLongPress}
          onRequest={handleSelectTab}
        />
      </View>
      {menu === undefined || menuTab === undefined ? null : (
        <View style={frame.contextOverlay} pointerEvents="box-none">
          <TabContextMenu
            key={menuTab.name}
            anchor={{
              tab: menuTab.name,
              label: menuTab.section.label,
              centerX: trayMenuCenter(menu.index, INBOX_TABS.length, paneWidth),
            }}
            items={buildTabContextItems({
              tab: menuTab.name,
              sessions,
              workspaces,
              now: menu.openedAt,
              stale: !live,
            })}
            bottomOffset={reserved + space.control}
            onSelect={handleSelectItem}
            onDismiss={() => setMenu(undefined)}
          />
        </View>
      )}
    </View>
  );
}

const frame = StyleSheet.create({
  fill: { flex: 1 },
  column: { flex: 1, flexDirection: "column" },
  hidden: { display: "none" },
  toastHost: { position: "absolute", zIndex: 5 },
  contextOverlay: { ...StyleSheet.absoluteFill, zIndex: 4 },
  tray: {
    justifyContent: "center",
    zIndex: 2,
  },
});
