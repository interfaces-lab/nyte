import { useState } from "react";
import { router } from "expo-router";
import { css, html } from "react-strict-dom";
import type { ActOutcome, PartId, SessionId, SessionInfo } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import type { QuestionAnswers } from "@nyte-ai/plugin/question/schema";
import type { TaskState } from "@nyte-ai/plugin/client/presentation";
import { space } from "../ui/theme.ts";
import { Gutter } from "../ui/layout.tsx";
import type { AskedQuestion } from "./view-helpers.ts";
import { EmptyState } from "../ui/empty-state.tsx";
import { MessageRow } from "./messages.tsx";
import type { QueuedActions } from "./messages.tsx";
import { MessageScroller } from "./message-scroller.tsx";
import { conversationRows } from "./transcript-rows.ts";
import { WaitingSelection } from "../answers/waiting-selection.tsx";
import { ReviewStrip } from "../changes/review-strip.tsx";
import { ToolActivitySheet, useActivitySheet } from "./tool-activity-sheet.tsx";

/** The chat whose agent delegated this one; `name` is unknown until its row is read. */
export interface Parent {
  name: string | undefined;
}

interface TimelineProps {
  state: HeadView;
  mark: TaskState;
  sessionId: SessionId;
  parent: Parent | undefined;
  delegateNames: ReadonlyMap<SessionId, string>;
  subagents: readonly SessionInfo[];
  question: AskedQuestion | undefined;
  changes: HeadView["changes"] | undefined;
  queued: QueuedActions;
  onAnswer: (
    asked: AskedQuestion,
    answers: QuestionAnswers,
  ) => Promise<ActOutcome<unknown> | undefined>;
  onReport: (part: PartId, message: string) => void;
  headerHeight: number;
}

export function Timeline({
  state,
  mark,
  sessionId,
  parent,
  delegateNames,
  subagents,
  question,
  changes,
  queued,
  onAnswer,
  onReport,
  headerHeight,
}: TimelineProps) {
  const [now] = useState(Date.now);
  const transcript = conversationRows(state, { subagent: parent !== undefined });
  const parentName = parent?.name ?? "Parent agent";
  const activity = useActivitySheet(transcript);
  const asking = question !== undefined;

  const rows = transcript.map((row) => ({
    messageId: row.id,
    scrollAnchor: row.kind === "user",
    row,
  }));

  const openFile = (path: string) => {
    router.push(`/changes/${sessionId}?path=${encodeURIComponent(path)}`);
  };

  const openCanvas = (part: PartId) => {
    router.push(`/canvas/${sessionId}?part=${encodeURIComponent(part)}`);
  };

  return (
    <>
      <MessageScroller
        data={rows}
        getItemType={(item) => item.row.kind}
        extraData={[mark, asking, parentName, subagents, delegateNames]}
        renderItem={({ item }) => (
          <MessageRow
            item={item.row}
            mark={mark}
            asking={asking}
            now={now}
            parentName={parentName}
            delegateNames={delegateNames}
            subagents={subagents}
            queued={queued}
            onOpenActivity={activity.openActivity}
            onReport={onReport}
            onOpenCanvas={openCanvas}
          />
        )}
        contentContainerStyle={{ paddingTop: headerHeight, paddingBottom: space.slot }}
        ListEmptyComponent={
          <Gutter>
            <EmptyState title="Start a chat" description="Send a message to your Mac." />
          </Gutter>
        }
        ListFooterComponent={
          question !== undefined ? (
            <html.div style={styles.footer}>
              <WaitingSelection
                question={question.question}
                origin={question.origin}
                onReply={(answers) => onAnswer(question, answers)}
              />
            </html.div>
          ) : changes !== undefined ? (
            <html.div style={styles.footer}>
              <ReviewStrip changes={changes} sessionId={sessionId} />
            </html.div>
          ) : null
        }
      />
      <ToolActivitySheet
        open={activity.open}
        session={sessionId}
        parts={activity.parts}
        delegateNames={delegateNames}
        onClose={activity.close}
        onOpenFile={openFile}
        onOpenSession={(child) => router.push(`/chat/${child}`)}
      />
    </>
  );
}

const styles = css.create({
  footer: { display: "flex", flexDirection: "column", paddingTop: space.slot },
});
