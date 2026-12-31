import { useState } from "react";
import { View } from "react-native";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { css, html } from "react-strict-dom";
import type { IdChat } from "@nyte-ai/sdk/server";
import { ChatAsksProvider } from "../answers/chat-asks.tsx";
import { createPhotoReply, PhotoReply } from "../composer/photo-reply.ts";
import { awaitingHost } from "../computers/host-status.ts";
import { ScrollEdgeView } from "../../modules/nyte-native/src/scroll-edge.ts";
import { useReduceTransparency } from "../ui/glass.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { LateLoader } from "../ui/late-loader.tsx";
import { ReadingColumn, Screen, useScreenInsets } from "../ui/layout.tsx";
import { OfflineEmptyState } from "../ui/offline-empty-state.tsx";
import { space, tokens, useTheme } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { ChatProvider, useChatStructure } from "./active-chat.tsx";
import { ChatDock } from "./chat-dock.tsx";
import { ChatHeader } from "./chat-header.tsx";
import { ChatTasksProvider } from "./chat-tasks.tsx";
import { MessageScrollerContext, useMessageScroller } from "./message-scroller.tsx";
import { Transcript } from "./transcript-list.tsx";

/** Keeps each open chat and its draft scoped to its route. */
export function ChatScreen({ chat }: { chat: IdChat }) {
  const focused = useIsFocused();
  const canGoBack = focused && router.canGoBack();

  useKeyCommand("back", canGoBack ? () => router.back() : undefined);
  useArrivedInPlace();

  return (
    <ChatProvider key={chat} chat={chat}>
      <ChatTasksProvider chat={chat}>
        <ChatAsksProvider chat={chat}>
          <ChatHeader />
          <ChatBody />
        </ChatAsksProvider>
      </ChatTasksProvider>
    </ChatProvider>
  );
}

function useArrivedInPlace() {
  const from = useLocalSearchParams<{ from?: string }>().from;

  useMountEffect(() => {
    if (from !== undefined) router.setParams({ from: undefined });
  });
}

function ChatBody() {
  const { feedError, hasSnapshot, host, started } = useChatStructure();

  if (hasSnapshot || started) return <ChatContent />;

  if (feedError !== undefined) {
    return (
      <Screen centered readingColumn>
        <Unavailable
          title="Couldn't load this chat"
          description={feedError}
          systemImage="exclamationmark.bubble"
        />
      </Screen>
    );
  }

  if (!awaitingHost(host.status)) {
    return (
      <Screen centered readingColumn>
        <OfflineEmptyState resource="chat" />
      </Screen>
    );
  }

  return <ChatContent loading />;
}

function ChatContent({ loading = false }: { loading?: boolean }) {
  const scroller = useMessageScroller();
  const [reply] = useState(createPhotoReply);
  const { top } = useScreenInsets();
  const { paper } = useTheme();
  const opaque = useReduceTransparency();
  const headerHeight = top + space.turn;

  return (
    <html.div style={styles.screen}>
      <PhotoReply value={reply}>
        <MessageScrollerContext value={scroller}>
          <ReadingColumn>
            {loading ? <LateLoader label="Loading chat" /> : <Transcript />}
          </ReadingColumn>
          {opaque ? (
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                height: top,
                backgroundColor: paper,
              }}
            />
          ) : (
            <ScrollEdgeView
              edge="top"
              pointerEvents="none"
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                height: headerHeight,
                backgroundImage: `linear-gradient(180deg, ${paper}E6 0%, ${paper}BA 56%, ${paper}4D 80%, ${paper}00 100%)`,
              }}
            />
          )}
          <ChatDock />
        </MessageScrollerContext>
      </PhotoReply>
    </html.div>
  );
}

const styles = css.create({
  screen: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    height: "100%",
    backgroundColor: tokens.paper,
  },
});
