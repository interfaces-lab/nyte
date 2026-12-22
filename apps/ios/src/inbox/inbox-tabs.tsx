import { StyleSheet, View } from "react-native";
import { router, useIsFocused, usePathname } from "expo-router";
import { TabList, TabSlot, TabTrigger, Tabs } from "expo-router/ui";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHostPresentation, useHostStatus } from "../computers/host-context.tsx";
import { Drawer, useDrawer } from "../ui/drawer.tsx";
import { NoticeCard } from "../ui/notice-card.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { StatusLine } from "../ui/status-line.tsx";
import { sizes, space } from "../ui/theme.ts";
import { dismissChatNotification, useChatNotification } from "./chat-notification.ts";
import { INBOX_TAB } from "./inbox-navigation.ts";
import { HomeSidebar } from "./home-sidebar.tsx";
import { useServerFeeds } from "./server-feeds.tsx";

const TOAST_SHOWN_MS = 5000;

export function InboxTabs() {
  const shown = useIsFocused();

  return (
    <Tabs style={frame.fill}>
      <Drawer panel={<HomeSidebar />}>
        <InboxTabsFrame shown={shown} />
      </Drawer>
      <TabList style={frame.hidden}>
        <TabTrigger name={INBOX_TAB.name} href={INBOX_TAB.href} />
      </TabList>
    </Tabs>
  );
}

function InboxTabsFrame({ shown }: { shown: boolean }) {
  const insets = useSafeAreaInsets();
  const drawer = useDrawer();
  const notification = useChatNotification();
  const { chats, roots: sessions } = useServerFeeds();
  const { status, copy } = useHostStatus(chats.status === "ready");
  const savedAt = useHostPresentation((host) => host.since);
  const live = status.kind === "live" || status.kind === "syncing";
  const top = copy.shown ? 0 : insets.top;
  const onChats = usePathname() === "/";
  const activeToast = shown && !drawer?.open ? notification : undefined;

  return (
    <View style={frame.column}>
      <StatusLine
        copy={copy}
        topBleed={insets.top}
        savedAt={!live && onChats && sessions.length > 0 ? savedAt : undefined}
      />
      <View style={frame.fill}>
        <TabSlot detachInactiveScreens={false} style={frame.fill} />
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
              accessibilityHint="Opens the chat"
              onPress={() => {
                dismissChatNotification();
                router.push(`/chat/${activeToast.chat}`);
              }}
              onDismissed={dismissChatNotification}
            />
          </View>
        )}
      </View>
    </View>
  );
}

const frame = StyleSheet.create({
  fill: { flex: 1 },
  column: { flex: 1, flexDirection: "column" },
  hidden: { display: "none" },
  toastHost: { position: "absolute", zIndex: 5 },
});
