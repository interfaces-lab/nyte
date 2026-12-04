import { useHeaderHeight } from "expo-router/react-navigation";
import type { HeadView } from "@nyte-ai/sdk/client";
import { QuestionCard } from "../answers/question-card.tsx";
import { ChangesStrip } from "../changes/changes-strip.tsx";
import { space } from "../ui/theme.ts";
import { useActiveChat } from "./active-chat.tsx";
import { MessageScroller } from "./message-scroller.tsx";
import { transcriptRows } from "./transcript.ts";
import { TranscriptEntry } from "./transcript-entry.tsx";

/** The chat's rows in a list that follows new ones, with the open question or the changes last. */
export function Transcript({ view }: { view: HeadView }) {
  const headerHeight = useHeaderHeight();
  const subagent = useActiveChat().parent !== undefined;
  const rows = transcriptRows(view, { subagent });

  const items = rows.map((row, index) => ({
    messageId: row.id,
    scrollAnchor: row.kind === "user",
    row,
    afterWork: rows[index - 1]?.kind === "work",
  }));

  return (
    <MessageScroller
      data={items}
      getItemType={(item) => item.row.kind}
      renderItem={({ item }) => <TranscriptEntry row={item.row} afterWork={item.afterWork} />}
      contentContainerStyle={{ paddingTop: headerHeight, paddingBottom: space.slot }}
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
