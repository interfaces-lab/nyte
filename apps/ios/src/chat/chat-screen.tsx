import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { css, html } from "react-strict-dom";
import type { IdChat } from "@nyte-ai/sdk/server";
import { ChatAsksProvider } from "../answers/chat-asks.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { ReadingColumn, Screen } from "../ui/layout.tsx";
import { OfflineEmptyState } from "../ui/offline-empty-state.tsx";
import { tokens } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { useIsDetailRoot } from "../workspace/pane.ts";
import { ChatProvider, useActiveChat } from "./active-chat.tsx";
import { ChatDock } from "./chat-dock.tsx";
import { ChatHeader } from "./chat-header.tsx";
import { ChatTasksProvider } from "./chat-tasks.tsx";
import { MessageScrollerContext, useMessageScroller } from "./message-scroller.tsx";
import { Transcript } from "./transcript-list.tsx";
import { TranscriptSkeleton } from "./transcript-skeleton.tsx";

/** One chat: its header, its transcript and the dock with the composer. */
export function ChatScreen({ chat }: { chat: IdChat }) {
  const focused = useIsFocused();
  const detailRoot = useIsDetailRoot();
  const canGoBack = focused && !detailRoot && router.canGoBack();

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
  const { feed, snapshot, away, started } = useActiveChat();

  if (snapshot !== undefined || started) return <ChatContent />;

  if (feed.status === "error") {
    return (
      <Screen centered readingColumn>
        <Unavailable
          title="Couldn't load this chat"
          description={feed.message}
          systemImage="exclamationmark.bubble"
        />
      </Screen>
    );
  }

  if (away !== undefined) {
    return (
      <Screen centered readingColumn>
        <OfflineEmptyState resource="chat" />
      </Screen>
    );
  }

  return (
    <Screen readingColumn>
      <TranscriptSkeleton />
    </Screen>
  );
}

function ChatContent() {
  const scroller = useMessageScroller();

  return (
    <html.div style={styles.screen}>
      <MessageScrollerContext value={scroller}>
        <ReadingColumn>
          <Transcript />
        </ReadingColumn>
        <ChatDock />
      </MessageScrollerContext>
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
