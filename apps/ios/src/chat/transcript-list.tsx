import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useIsFocused } from "expo-router";
import { css, html } from "react-strict-dom";
import type { IdRun } from "@nyte-ai/sdk/server";
import { firstUnread, taskEnded, visitBoundary } from "@nyte-ai/sdk/view";
import type { Reply, TurnView } from "@nyte-ai/sdk/view";
import { AskCards, useAsking } from "../answers/ask-cards.tsx";
import { useScreenInsets } from "../ui/layout.tsx";
import { space } from "../ui/theme.ts";
import { useActiveChat, useChatStructure } from "./active-chat.tsx";
import type { ActiveChat } from "./active-chat.tsx";
import { ChangesCard } from "./changes-card.tsx";
import { useChatTasks } from "./chat-tasks.tsx";
import { MessageScroller } from "./message-scroller.tsx";
import { TranscriptEntry } from "./transcript-entry.tsx";
import { createTranscriptItems } from "./transcript-items.ts";

const NO_REPORTS: ReadonlySet<IdRun> = new Set();

/** Renders the ordered transcript and follows read state while this chat is visible. */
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
  const latest = active.turns.at(-1);
  const items = select({
    turns: active.turns,
    runs: active.runs,
    inbox: active.snapshot?.inbox ?? [],
    held: active.snapshot?.chat.held === true,
    unsent: active.unsent,
    parent: active.parent?.id,
    earlier: active.loadEarlier !== undefined,
    unread,
    compacting:
      active.fresh &&
      active.snapshot?.live?.items.some((item) => item.kind === "compaction") === true,
    fresh: active.fresh,
    reports,
  });

  useMarkRead(active, looking);

  return (
    <MessageScroller
      chat={active.id}
      workingTurn={active.fresh && latest?.working ? latest.turn.id : undefined}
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
  if (jobs.length === 0) return NO_REPORTS;
  let ended: Set<IdRun> | undefined;
  for (let i = 0; i < jobs.length; i += 1) {
    const job = jobs[i];
    if (job !== undefined && job.run !== undefined && taskEnded(job.state)) {
      ended ??= new Set();
      ended.add(job.run);
    }
  }
  return ended ?? NO_REPORTS;
}

function TranscriptFooter() {
  const chat = useChatStructure();
  const asking = useAsking();
  const card = chat.latestTurnChanges;

  if (asking) {
    return (
      <html.div style={styles.asks}>
        <AskCards />
      </html.div>
    );
  }

  if (chat.latestTurnWorking || card === undefined || card.files.length === 0) {
    return null;
  }

  return <ChangesCard card={card} chat={chat.id} />;
}

function allTurnsLoaded(turns: readonly TurnView[]): boolean {
  for (let i = 0; i < turns.length; i += 1) {
    const turn = turns[i];
    if (turn !== undefined && !turn.loaded) return false;
  }
  return true;
}

function finiteReplies(turns: readonly TurnView[]): Reply[] {
  const replies: Reply[] = [];
  for (let i = 0; i < turns.length; i += 1) {
    const turn = turns[i];
    if (turn === undefined) continue;
    for (let j = 0; j < turn.replies.length; j += 1) {
      const reply = turn.replies[j];
      if (reply !== undefined && Number.isFinite(reply.at)) replies.push(reply);
    }
  }
  return replies;
}

function useUnreadRow(active: ActiveChat, looking: boolean): string | undefined {
  const [visit, setVisit] = useState<number | null>();

  if (visit === null && looking) return undefined;

  const readThrough = active.snapshot?.read_through;
  const settled = active.fresh && allTurnsLoaded(active.turns);
  if ((!settled || readThrough === undefined) && visit == null) return undefined;

  const replies = finiteReplies(active.turns);
  const observed = visitBoundary({
    visit,
    readThrough,
    settled,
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
    looking && latest !== undefined && active.fresh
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
