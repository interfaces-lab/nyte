import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useIsFocused } from "expo-router";
import { css, html } from "react-strict-dom";
import type { IdRun } from "@nyte-ai/sdk/server";
import { firstUnread, taskEnded, visitBoundary } from "@nyte-ai/sdk/view";
import { AskCards, useAsking } from "../answers/ask-cards.tsx";
import { ChangesStrip } from "../changes/changes-strip.tsx";
import { useScreenInsets } from "../ui/layout.tsx";
import { space } from "../ui/theme.ts";
import { useActiveChat } from "./active-chat.tsx";
import type { ActiveChat } from "./active-chat.tsx";
import { useChatTasks } from "./chat-tasks.tsx";
import { MessageScroller } from "./message-scroller.tsx";
import { TranscriptEntry } from "./transcript-entry.tsx";
import { createTranscriptItems } from "./transcript-items.ts";

/**
 * The chat's rows in a list that follows new ones, with older turns read as it nears the top. The
 * reply the person hadn't read when the chat opened gets a divider, and the chat is marked read
 * while its end shows.
 */
export function Transcript() {
  const insets = useScreenInsets();
  const active = useActiveChat();
  const [select] = useState(createTranscriptItems);
  const [atEnd, setAtEnd] = useState(false);
  const focused = useIsFocused();
  const looking = atEnd && focused;
  const reading = useRef(false);
  const unread = useUnreadRow(active, looking);
  const reports = endedJobRuns(useChatTasks().jobs);
  const items = select({
    turns: active.turns,
    inbox: active.snapshot?.inbox ?? [],
    held: active.snapshot?.chat.held === true,
    unsent: active.unsent,
    parent: active.parent?.id,
    earlier: active.loadEarlier !== undefined,
    unread,
    fresh: active.fresh,
    reports,
  });

  useMarkRead(active, looking);

  return (
    <MessageScroller
      chat={active.id}
      onAtEndChange={setAtEnd}
      data={items}
      getItemType={(item) => item.row.kind}
      renderItem={({ item }) => <TranscriptEntry row={item.row} afterWork={item.afterWork} />}
      onStartReached={() => {
        if (reading.current || active.loadEarlier === undefined) return;
        reading.current = true;
        void active
          .loadEarlier()
          .catch(() => undefined)
          .finally(() => {
            reading.current = false;
          });
      }}
      contentContainerStyle={{ paddingTop: insets.top, paddingBottom: space.slot }}
      ListFooterComponent={<TranscriptFooter />}
      ListFooterComponentStyle={{ paddingTop: space.slot }}
    />
  );
}

function endedJobRuns(jobs: ReturnType<typeof useChatTasks>["jobs"]): ReadonlySet<IdRun> {
  return new Set(
    jobs.flatMap((job) => (job.run !== undefined && taskEnded(job.state) ? [job.run] : [])),
  );
}

function TranscriptFooter() {
  const active = useActiveChat();
  const asking = useAsking();
  const latest = active.turns.at(-1);
  const card = latest?.run?.changes;

  if (asking) {
    return (
      <html.div style={styles.asks}>
        <AskCards />
      </html.div>
    );
  }

  if (latest === undefined || latest.working || card === undefined || card.files.length === 0) {
    return null;
  }

  return <ChangesStrip card={card} chat={active.id} />;
}

function useUnreadRow(active: ActiveChat, looking: boolean): string | undefined {
  const [visit, setVisit] = useState<number | null>();
  const replies = active.turns
    .flatMap((turn) => turn.replies)
    .filter((reply) => Number.isFinite(reply.at));
  const observed = visitBoundary({
    visit,
    readThrough: active.snapshot?.read_through,
    settled: active.reconciled && active.turns.every((turn) => turn.loaded),
    looking,
    replies,
  });

  if (observed !== visit) setVisit(observed);

  return firstUnread(observed, replies)?.row;
}

function useMarkRead(active: ActiveChat, looking: boolean) {
  const { connection, id } = active;
  const latest = active.turns.at(-1);
  const mark =
    looking && latest !== undefined && active.reconciled
      ? `${latest.turn.id}:${String(latest.replies.length)}:${latest.run?.status ?? ""}`
      : undefined;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- marks the chat read on the server while the person can see its newest turn in the foreground
  useEffect(() => {
    if (mark === undefined) return;
    const send = () => void connection.call("chats.mark_read", { chat: id }).catch(() => undefined);

    if (AppState.currentState === "active") send();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") send();
    });

    return () => subscription.remove();
  }, [connection, id, mark]);
}

const styles = css.create({
  asks: { display: "flex", flexDirection: "column", gap: space.slot },
});
