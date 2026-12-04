import { View } from "react-native";
import { useHeaderHeight } from "expo-router/react-navigation";
import { css, html } from "react-strict-dom";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import type { QuestionAnswers } from "@nyte-ai/plugin/question/schema";
import type { TaskState } from "@nyte-ai/plugin/client/presentation";
import type {
  ActOutcome,
  Configuration,
  Delivery,
  HeadName,
  PartId,
  SessionId,
  SessionInfo,
  WorkspaceId,
} from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import type { DraftContent } from "../media/attachments.ts";
import { Gutter } from "../ui/layout.tsx";
import { layout, space, textStyles, textTones, tokens } from "../ui/theme.ts";
import type { AskedQuestion } from "./view-helpers.ts";
import { Composer } from "../composer/composer.tsx";
import type { QueuedActions } from "./messages.tsx";
import type { SendOutcome } from "./remote-chat.ts";
import { SubagentBar } from "./subagent-bar.tsx";
import {
  MessageScrollerButton,
  MessageScrollerProvider,
  useMessageScrollerProvider,
} from "./message-scroller.tsx";
import { Timeline } from "./timeline.tsx";
import type { Parent } from "./timeline.tsx";

interface ChatScreenProps {
  state: HeadView;
  mark: TaskState;
  title: string;
  heads: readonly HeadName[];
  health: string | undefined;
  updated: string | undefined;
  sessionId: SessionId;
  workspace: WorkspaceId | undefined;
  head: string;
  configuration: Configuration | null;
  sending: boolean;
  error: string | undefined;
  onSend: (content: DraftContent, delivery?: Delivery) => Promise<SendOutcome>;
  onStop: () => void;
  stopping: boolean;
  question: AskedQuestion | undefined;
  onAnswer: (
    asked: AskedQuestion,
    answers: QuestionAnswers,
  ) => Promise<ActOutcome<unknown> | undefined>;
  queued: QueuedActions;
  onReport: (part: PartId, message: string) => void;
  onChooseHead: (head: HeadName) => void;
  delegateNames: ReadonlyMap<SessionId, string>;
  subagents: readonly SessionInfo[];
  changes: HeadView["changes"] | undefined;
  parent: Parent | undefined;
  onOpenParent: (() => void) | undefined;
}

export function ChatScreen({
  state,
  mark,
  title,
  heads,
  health,
  updated,
  sessionId,
  workspace,
  head,
  configuration,
  sending,
  error,
  onSend,
  onStop,
  stopping,
  question,
  onAnswer,
  queued,
  onReport,
  onChooseHead,
  delegateNames,
  subagents,
  changes,
  parent,
  onOpenParent,
}: ChatScreenProps) {
  const headerHeight = useHeaderHeight();

  const scroller = useMessageScrollerProvider({
    autoScroll: true,
    scrollPreviousItemPeek: space.gutter,
  });

  const execution = state.execution;
  const running = execution.kind !== "idle";
  const failed = execution.kind === "idle" && execution.lastRun?.end.kind === "failed";
  const { composerRef, onComposerLayout, anchorSend } = scroller;
  const answerable = question !== undefined;

  const placeholder =
    running && title !== "" ? `Steer ${title}…` : failed ? "Reply to retry" : "Follow up…";

  return (
    <html.div style={styles.screen}>
      <MessageScrollerProvider value={scroller}>
        <View style={{ flexGrow: 1, flexBasis: 0, minHeight: 0 }}>
          <Timeline
            state={state}
            mark={mark}
            sessionId={sessionId}
            head={head}
            parent={parent}
            delegateNames={delegateNames}
            subagents={subagents}
            question={question}
            changes={changes}
            queued={queued}
            onAnswer={onAnswer}
            onReport={onReport}
            headerHeight={headerHeight}
          />
        </View>
        <KeyboardStickyView style={{ position: "absolute", width: "100%", bottom: 0, zIndex: 1 }}>
          <MessageScrollerButton
            label={answerable ? "Answer question" : "Latest"}
            prominent={answerable}
          />
          <View ref={composerRef} onLayout={onComposerLayout}>
            {health === undefined && updated === undefined ? null : (
              <Gutter align="center">
                <html.div style={styles.connection}>
                  {health === undefined ? null : (
                    <html.p role="status" style={[textStyles.meta, textTones.label]}>
                      {health}
                    </html.p>
                  )}
                  {updated === undefined ? null : (
                    <html.p style={textStyles.meta}>{updated}</html.p>
                  )}
                </html.div>
              </Gutter>
            )}
            {onOpenParent !== undefined ? (
              <SubagentBar
                running={running}
                stopping={stopping}
                onOpenParent={onOpenParent}
                onStop={onStop}
              />
            ) : (
              <Composer
                target={{
                  kind: "session",
                  sessionId,
                  head,
                  heads,
                  config: configuration,
                  workspace,
                  catalog: state.catalog,
                  sending,
                  running,
                  stopping,
                  error,
                  onSend: (content, delivery) => anchorSend(onSend(content, delivery)),
                  onStop,
                  onChooseHead,
                }}
                placeholder={placeholder}
              />
            )}
          </View>
        </KeyboardStickyView>
      </MessageScrollerProvider>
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
  connection: {
    display: "flex",
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    columnGap: layout.controlGap,
    paddingBottom: space.hairline,
  },
});
