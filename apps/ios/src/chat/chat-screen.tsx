import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { css, html } from "react-strict-dom";
import type { SessionId } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { dismissRefusedStart } from "../composer/start-journal.ts";
import { describeHostError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { ReadingColumn } from "../ui/layout.tsx";
import { space, tokens } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { useIsDetailRoot } from "../workspace/pane.ts";
import { ChatProvider, useActiveChat } from "./active-chat.tsx";
import type { ActiveChat } from "./active-chat.tsx";
import { ChatDock } from "./chat-dock.tsx";
import { ChatHeader } from "./chat-header.tsx";
import { MessageScrollerContext, useMessageScroller } from "./message-scroller.tsx";
import { Transcript } from "./transcript-list.tsx";
import { TranscriptSkeleton } from "./transcript-skeleton.tsx";
import { DEVICE } from "../ui/device.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";

/** One chat: its header, its transcript and the dock with the composer. */
export function ChatScreen({ session }: { session: SessionId }) {
  const focused = useIsFocused();
  const detailRoot = useIsDetailRoot();
  const canGoBack = focused && !detailRoot && router.canGoBack();

  useKeyCommand("back", canGoBack ? () => router.back() : undefined);
  useArrivedInPlace();

  return (
    <ChatProvider session={session}>
      <ChatHeader />
      <ChatBody />
    </ChatProvider>
  );
}

function useArrivedInPlace() {
  const from = useLocalSearchParams<{ from?: string }>().from;

  useMountEffect(() => {
    if (from !== undefined) router.setParams({ from: undefined });
  });
}

type ChatBodyState =
  | { kind: "content"; view: HeadView }
  | { kind: "refused"; message: string }
  | { kind: "loading" }
  | { kind: "unsaved"; reason: string }
  | { kind: "failed"; message: string };

function ChatBody() {
  const active = useActiveChat();
  const { newerHost, store } = useHost();
  const headerHeight = useHeaderHeight();
  const body = chatBodyState(active, newerHost);

  switch (body.kind) {
    case "content":
      return <ChatContent view={body.view} />;
    case "refused":
      return (
        <html.div style={[styles.screen, styles.centered]}>
          <Unavailable
            title="Couldn't start this agent"
            description={`${body.message} Your message is back on Home.`}
            systemImage="exclamationmark.bubble"
            actions={[
              {
                label: "Edit Message",
                prominent: true,
                onPress: () => {
                  dismissRefusedStart(store.records, active.session);
                  router.dismissTo("/");
                },
              },
            ]}
          />
        </html.div>
      );
    case "loading":
      return (
        <html.div style={[styles.screen, styles.below(headerHeight)]}>
          <ReadingColumn>
            <TranscriptSkeleton />
          </ReadingColumn>
        </html.div>
      );
    case "unsaved":
      return (
        <html.div style={[styles.screen, styles.centered]}>
          <Unavailable
            title={`Not saved on this ${DEVICE}`}
            description={body.reason}
            systemImage="icloud.slash"
          />
        </html.div>
      );
    case "failed":
      return (
        <html.div style={[styles.screen, styles.centered]}>
          <Unavailable
            title="Couldn't load this chat"
            description={body.message}
            systemImage="exclamationmark.bubble"
          />
        </html.div>
      );
    default: {
      const exhaustive: never = body;

      return exhaustive;
    }
  }
}

function chatBodyState(active: ActiveChat, newerHost: boolean): ChatBodyState {
  const chat = active.chat;

  if (active.start?.kind === "refused") return { kind: "refused", message: active.start.message };

  if (chat.view !== undefined) return { kind: "content", view: chat.view };

  if (active.away !== undefined) return { kind: "unsaved", reason: active.away };

  if (chat.loadError !== undefined) {
    return { kind: "failed", message: describeHostError(chat.loadError, newerHost) };
  }

  return { kind: "loading" };
}

function ChatContent({ view }: { view: HeadView }) {
  const scroller = useMessageScroller();

  return (
    <html.div style={styles.screen}>
      <MessageScrollerContext value={scroller}>
        <ReadingColumn>
          <Transcript view={view} />
        </ReadingColumn>
        <ChatDock view={view} />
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
  centered: { justifyContent: "center" },
  below: (top: number) => ({ paddingTop: top + space.slot }),
});
