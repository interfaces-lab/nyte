import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { useIsFocused } from "expo-router";
import type { CommitId } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { QuestionCard } from "../answers/question-card.tsx";
import { ChangesStrip } from "../changes/changes-strip.tsx";
import { useHost } from "../computers/host-context.tsx";
import { useScreenInsets } from "../ui/layout.tsx";
import { space } from "../ui/theme.ts";
import { useActiveChat } from "./active-chat.tsx";
import { MessageScroller } from "./message-scroller.tsx";
import { seeWhileForeground } from "./seen.ts";
import { TranscriptEntry } from "./transcript-entry.tsx";
import { createTranscriptItems } from "./transcript-items.ts";
import { MAIN_HEAD } from "./use-chat-view.ts";

/** The chat's rows in a list that follows new ones, with the open question or the changes last. */
export function Transcript({ view }: { view: HeadView }) {
  const insets = useScreenInsets();
  const { session, head, parent } = useActiveChat();
  const [select] = useState(createTranscriptItems);
  const items = select(view, parent !== undefined);
  const [atEnd, setAtEnd] = useState(false);
  const focused = useIsFocused();
  const { client } = useHost();
  const tip = atEnd && focused ? tipCommit(view) : undefined;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- only acknowledge commits when the focused list has actually reached the newest message
  useEffect(() => {
    if (tip === undefined) return;
    return seeWhileForeground({
      appState: AppState,
      tip,
      see: (commit) =>
        client
          .session(session)
          .head(head ?? MAIN_HEAD)
          .see(commit),
    });
  }, [client, session, head, tip]);

  return (
    <MessageScroller
      session={session}
      head={head}
      onAtEndChange={setAtEnd}
      data={items}
      getItemType={(item) => item.row.kind}
      renderItem={({ item }) => <TranscriptEntry row={item.row} afterWork={item.afterWork} />}
      contentContainerStyle={{ paddingTop: insets.top, paddingBottom: space.slot }}
      ListFooterComponent={<TranscriptFooter view={view} />}
      ListFooterComponentStyle={{ paddingTop: space.slot }}
    />
  );
}

function TranscriptFooter({ view }: { view: HeadView }) {
  const active = useActiveChat();
  const asked = active.question;
  const execution = view.execution;

  if (asked !== undefined) {
    return (
      <QuestionCard
        key={asked.question.part}
        question={asked.question}
        origin={asked.origin}
        onReply={(answers) => active.actions.answer(asked, answers)}
      />
    );
  }

  if (execution.kind !== "idle" || execution.lastRun === null || view.changes.length === 0) {
    return null;
  }

  return <ChangesStrip changes={view.changes} sessionId={active.session} />;
}

function tipCommit(view: HeadView): CommitId | undefined {
  for (let i = view.messages.length - 1; i >= 0; i -= 1) {
    const message = view.messages[i];

    if (message?.status.kind === "landed" || message?.status.kind === "settled") {
      return message.status.commit;
    }
  }

  return undefined;
}
