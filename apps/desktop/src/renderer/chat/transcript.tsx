import type {
  ChatsLive,
  ChatsRunView,
  ChatsTurn,
  ChatsWorkChange,
  IdEntry,
  StoreItem,
  StoreSequence,
} from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import { Loader } from "@nyte-ai/ui/loader";
import { Marker, MarkerContent, MarkerIcon } from "@nyte-ai/ui/marker";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import { Fragment, useImperativeHandle, useState } from "react";
import type { ReactElement, Ref } from "react";
import type { MentionFile } from "../feeds/use-folder-files.ts";
import type { FeedState } from "@nyte-ai/sdk/react";
import {
  changesRowView,
  failureNotice,
  firstUnread,
  messageSource,
  parseTimestampMs,
  promptSpans,
  runFailure,
  showsTool,
  stepRowView,
  transcriptPartKey,
  transcriptTurns,
  visitBoundary,
} from "@nyte-ai/sdk/view";
import { useWindowFocused } from "../lib/use-window-focused.ts";
import { Prose } from "../shared/prose.tsx";
import { FilesChangedSlot } from "./files-changed-slot.tsx";
import { transcriptStyles } from "./transcript.stylex.ts";
import { FileOpenerContext, useFileOpener } from "./open-file-context.ts";
import {
  TranscriptControlsContext,
  TranscriptScopeContext,
  useTranscriptScope,
} from "./transcript-context.ts";
import type { TranscriptScope } from "./transcript-context.ts";
import type { OpenFile } from "./open-file-context.ts";
import { MarkdownAnswer } from "./markdown-answer.tsx";
import { StepEntryView, StepGroupFactsView } from "./steps/group.tsx";
import { SubagentGroupView, useChildRows } from "./tools/subagent-call.tsx";
import { ReportLine } from "./report-line.tsx";
import { ViewportInput } from "./scroll/viewport-input.tsx";
import type {
  MessageSource,
  PromptSpan,
  TranscriptDisplayPart,
  TurnView,
  UserContent,
} from "@nyte-ai/sdk/view";
import { useTranscriptScroll } from "./scroll/use-transcript-scroll.ts";
import { UserMessageView } from "./user-message.tsx";
import { TranscriptCanvasView } from "../canvas/transcript-canvas.tsx";
import type { MessageEditing } from "./user-message.tsx";
import { turnStyles as userMessageStyles } from "./user-message.stylex.ts";
import { RecoveryAction } from "./turn-recovery.tsx";
import { UnreadDivider } from "./transcript-unread-view.tsx";
import { LiveTurn, RetryMarker } from "./live-turn.tsx";

export interface TranscriptHandle {
  /** Rule 2: sending follows the end. */
  readonly follow: () => void;
}

export interface ChatTranscriptProps {
  readonly turns: readonly ChatsTurn[];
  readonly runs: readonly ChatsRunView[];
  readonly work: ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>>;
  readonly live?: ChatsLive;
  /** The chat's read mark from `turns.watch`: replies past it when the chat opens are new. */
  readonly readThrough?: StoreSequence;
  readonly steered?: readonly StoreItem[];
  /** The chat holds its inbox since Stop: what waits lands with the owner's next message. */
  readonly held?: boolean;
  readonly cwd?: string;
  readonly files?: readonly MentionFile[];
  readonly loading?: boolean;
  readonly error?: string;
  readonly loadEarlier?: () => Promise<number>;
  readonly ref?: Ref<TranscriptHandle>;
  readonly messageEditing?: MessageEditing;
  readonly scope?: TranscriptScope;
  readonly onFork?: (entryId: IdEntry) => void;
  readonly onOpenChanges?: (path: string | null) => void;
  readonly onOpenFile?: OpenFile;
  readonly onOpenUrl?: (url: string) => void;
  readonly onScrollToLatest?: () => void;
  readonly loadPatch?: (path: string) => Promise<string>;
}

function TurnPart({
  part,
  running,
  cwd,
  files,
  onOpenUrl,
}: {
  readonly part: TranscriptDisplayPart;
  readonly running: boolean;
  readonly cwd: string | undefined;
  readonly files: readonly MentionFile[] | undefined;
  readonly onOpenUrl: ((url: string) => void) | undefined;
}): ReactElement | null {
  const openFile = useFileOpener();
  const parent = useTranscriptScope()?.chatId;

  switch (part.kind) {
    case "step": {
      const view = stepRowView({ messages: part.messages, running });
      if (view.kind === "entry") {
        return (
          <StepEntryView
            entry={view.entry}
            cwd={cwd}
            thinkingOnly={false}
            titled={false}
            live={false}
          />
        );
      }
      const changes = part.messages.flatMap((message) =>
        showsTool(message) && message.state.phase === "settled" && message.state.changes !== null
          ? [message.state.changes]
          : [],
      );
      return (
        <StepGroupFactsView
          facts={view.facts}
          cwd={cwd}
          added={changes.reduce((sum, change) => sum + change.added, 0)}
          removed={changes.reduce((sum, change) => sum + change.removed, 0)}
          running={running}
        />
      );
    }
    case "agents":
      return <SubagentGroupView messages={part.messages} parent={parent} />;
    case "response":
      return (
        <Prose
          markdown={part.messages.map((message) => message.state.markdown).join("\n\n")}
          streaming={part.messages.some((message) => message.status.kind === "live")}
          files={files}
          onOpenFile={
            openFile === undefined ? undefined : (target) => openFile(target.path, target.lines)
          }
          onOpenUrl={onOpenUrl}
        />
      );
    case "part":
      if (part.message.partKind === "canvas") {
        return <TranscriptCanvasView view={part.message.state} />;
      }
      return part.message.partKind === "compaction" ? (
        <Marker role="status" {...props(transcriptStyles.statusMarker)}>
          Chat context summarized
        </Marker>
      ) : null;
  }
}

function spanSections(
  spans: readonly PromptSpan[],
  waiting: readonly StoreItem[],
  rows: (shown: TurnView | StoreItem) => ReactElement,
): readonly ReactElement[] {
  return [
    ...spans.map((span) => (
      <section
        key={span.id}
        data-turn-id={span.id}
        {...props(transcriptStyles.turn, span.joins && transcriptStyles.joinedTurn)}
      >
        {span.turns.map(rows)}
      </section>
    )),
    ...waiting.map((item) => (
      <section key={item.id} {...props(transcriptStyles.turn)}>
        {rows(item)}
      </section>
    )),
  ];
}

export function ChatTranscript({
  turns,
  runs,
  work,
  live,
  readThrough,
  steered = [],
  held = false,
  cwd,
  files,
  loading = false,
  error,
  loadEarlier,
  ref,
  messageEditing,
  scope: transcriptScope,
  onFork,
  onOpenChanges,
  onOpenFile,
  onOpenUrl,
  onScrollToLatest,
  loadPatch,
}: ChatTranscriptProps): ReactElement {
  const scroll = useTranscriptScroll({ ready: !loading, loadEarlier });
  useImperativeHandle(ref, () => ({ follow: scroll.follow }), [scroll.follow]);

  const agents = useChildRows(
    turns.some((turn) => turn.from !== undefined) || steered.some((item) => item.from !== undefined)
      ? transcriptScope?.chatId
      : undefined,
  );
  const leadRow = (
    id: IdEntry,
    source: MessageSource,
    content: UserContent,
    landed: { readonly clipped: boolean } | undefined,
  ): ReactElement | false =>
    source.kind !== "owner" ? (
      <div data-row-key={`prompt:${id}`} {...props(transcriptStyles.row)}>
        <ReportLine
          source={source}
          agent={
            source.kind === "report" ? agents.find((row) => row.id === source.from) : undefined
          }
          waiting={landed !== undefined ? undefined : held ? "held" : "next"}
        />
      </div>
    ) : (
      (content.text !== "" || content.files.length > 0) && (
        <div
          data-row-key={`prompt:${id}`}
          data-sticky-prompt={landed === undefined ? undefined : ""}
          {...props(transcriptStyles.row, landed !== undefined && userMessageStyles.userSticky)}
        >
          {landed === undefined ? (
            <UserMessageView content={content} pending held={held} />
          ) : (
            <UserMessageView
              content={content}
              entry={id}
              clipped={landed.clipped}
              editing={messageEditing}
            />
          )}
        </div>
      )
    );

  const shownTurns = transcriptTurns({
    turns,
    runs,
    work,
    live,
    canvases: transcriptScope?.canvases?.byCall,
  });

  const latestTurn = shownTurns.at(-1);
  const changes =
    latestTurn === undefined
      ? null
      : changesRowView({
          state: latestTurn.working ? "pending" : "ready",
          files: latestTurn.run?.changes?.files ?? [],
        });

  const [visit, setVisit] = useState<number | null>();
  const looking = useWindowFocused();
  const replies = shownTurns
    .flatMap((shown) => shown.replies)
    .filter((reply) => Number.isFinite(reply.at));
  const observed = visitBoundary({
    visit,
    readThrough,
    settled: !loading && shownTurns.every((shown) => shown.loaded),
    looking,
    replies,
  });
  if (observed !== visit) setVisit(observed);
  const unread = firstUnread(observed, replies)?.row;

  return (
    <TranscriptScopeContext value={transcriptScope && { ...transcriptScope, openUrl: onOpenUrl }}>
      <TranscriptControlsContext value={{ hold: scroll.onHold }}>
        <FileOpenerContext value={onOpenFile}>
          <div ref={scroll.frame} data-testid="transcript" {...props(transcriptStyles.frame)}>
            <FileTypeIconSprite />
            <div
              ref={scroll.setViewport}
              role="region"
              aria-label="Messages"
              tabIndex={-1}
              data-nyte-scrollport="balanced"
              {...props(transcriptStyles.viewport)}
            >
              <div ref={scroll.content} {...props(text.lg, transcriptStyles.column)}>
                {loadEarlier !== undefined && (
                  <div data-row-key="earlier">
                    <Marker role="status" {...props(transcriptStyles.statusMarker)}>
                      {scroll.earlierStalled ? (
                        <Button variant="ghost" onClick={scroll.askEarlier}>
                          Show Earlier Steps
                        </Button>
                      ) : (
                        <>
                          <MarkerIcon>
                            <Loader />
                          </MarkerIcon>
                          <MarkerContent>Loading Earlier Steps</MarkerContent>
                        </>
                      )}
                    </Marker>
                  </div>
                )}

                {loading && turns.length === 0 && error === undefined && (
                  <div role="status" {...props(text.base, transcriptStyles.loadingState)}>
                    Loading conversation…
                  </div>
                )}

                {error !== undefined && (
                  <Marker role="alert" {...props(transcriptStyles.statusMarker, intent.danger)}>
                    {error}
                  </Marker>
                )}

                {spanSections(promptSpans(shownTurns), steered, (shown) => {
                  if ("delivery" in shown) {
                    return (
                      <Fragment key={shown.id}>
                        {leadRow(
                          shown.id,
                          messageSource(shown),
                          { text: shown.text, files: shown.files ?? [] },
                          undefined,
                        )}
                      </Fragment>
                    );
                  }

                  const { turn, source, latest, run, working, parts, retry, lastOfRun } = shown;
                  const liveRow = shown.live;
                  const durationMs =
                    run?.ended_at !== undefined
                      ? Math.max(
                          0,
                          parseTimestampMs(run.ended_at) - parseTimestampMs(run.created_at),
                        )
                      : undefined;
                  const hasWork =
                    parts.length > 0 || (turn.work.calls ?? 0) > 0 || (turn.work.steps ?? 0) > 1;
                  const answer = turn.answer;
                  const failure = lastOfRun ? runFailure(run) : undefined;
                  const notice = failure === undefined ? undefined : failureNotice(failure);

                  return (
                    <Fragment key={turn.id}>
                      {leadRow(
                        turn.id,
                        source,
                        { text: turn.text ?? "", files: turn.files ?? [] },
                        { clipped: turn.clipped !== undefined },
                      )}

                      {parts.map((part, partIndex) => (
                        <Fragment key={transcriptPartKey(part)}>
                          {unread === transcriptPartKey(part) && <UnreadDivider />}
                          <div
                            data-row-key={transcriptPartKey(part)}
                            {...props(transcriptStyles.row)}
                          >
                            <TurnPart
                              part={part}
                              running={
                                working &&
                                partIndex === parts.length - 1 &&
                                (retry === undefined || liveRow.state === "grouped")
                              }
                              cwd={cwd}
                              files={files}
                              onOpenUrl={onOpenUrl}
                            />
                          </div>
                        </Fragment>
                      ))}

                      {answer !== undefined && unread === `answer:${answer.id}` && (
                        <UnreadDivider />
                      )}

                      {answer !== undefined && (
                        <div data-row-key={`answer:${answer.id}`} {...props(transcriptStyles.row)}>
                          <MarkdownAnswer
                            markdown={answer.text}
                            streaming={false}
                            latest={latest}
                            atMs={parseTimestampMs(answer.created_at) || undefined}
                            workedMs={hasWork ? durationMs : undefined}
                            cwd={cwd}
                            files={files}
                            onOpenFile={
                              onOpenFile === undefined
                                ? undefined
                                : (target) => onOpenFile(target.path, target.lines)
                            }
                            onFork={onFork !== undefined ? () => onFork(answer.id) : undefined}
                            onOpenUrl={onOpenUrl}
                          />
                        </div>
                      )}

                      {notice !== undefined && (
                        <div data-row-key={`failure:${turn.id}`} {...props(transcriptStyles.row)}>
                          <Marker
                            role={notice.tone === "danger" ? "alert" : "status"}
                            {...props(
                              transcriptStyles.statusMarker,
                              notice.tone === "danger" && intent.danger,
                            )}
                          >
                            {notice.text}
                            {notice.recovery !== undefined && (
                              <>
                                {" "}
                                <RecoveryAction recovery={notice.recovery} />
                              </>
                            )}
                          </Marker>
                        </div>
                      )}
                    </Fragment>
                  );
                })}

                {latestTurn?.retry !== undefined && (
                  <div
                    data-row-key="retry"
                    {...props(transcriptStyles.row, transcriptStyles.tailRow)}
                  >
                    <RetryMarker retry={latestTurn.retry} />
                  </div>
                )}

                {latestTurn?.working === true && (
                  <div
                    data-row-key="live"
                    {...props(transcriptStyles.row, transcriptStyles.tailRow)}
                  >
                    <LiveTurn live={latestTurn.live} />
                  </div>
                )}

                {changes !== null && (
                  <div
                    data-row-key="changes"
                    {...props(transcriptStyles.row, transcriptStyles.tailRow)}
                  >
                    <FilesChangedSlot
                      view={changes}
                      onOpenChanges={onOpenChanges}
                      loadPatch={loadPatch}
                    />
                  </div>
                )}

                {!loading && error === undefined && turns.length === 0 && steered.length === 0 && (
                  <div {...props(text.base, transcriptStyles.emptyState)}>No messages yet.</div>
                )}
              </div>
            </div>
            {scroll.viewport !== null && (
              <ViewportInput
                viewport={scroll.viewport}
                content={scroll.content}
                onPresent={scroll.onPresent}
                onResize={scroll.onResize}
                onHold={scroll.onHold}
                onInput={scroll.onInput}
                onPress={scroll.onPress}
              />
            )}
            <div
              aria-hidden
              data-slot="scroll-to-bottom"
              data-scroll-shown="false"
              {...props(transcriptStyles.scrollButton)}
            >
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="outline"
                      pill
                      iconOnly
                      aria-label="Scroll to bottom"
                      tabIndex={-1}
                      onClick={() => {
                        scroll.follow();
                        onScrollToLatest?.();
                      }}
                    >
                      <Icon name="arrow-down" size="sm" />
                    </Button>
                  }
                />
                <TooltipContent side="top">Scroll to bottom</TooltipContent>
              </Tooltip>
            </div>
          </div>
        </FileOpenerContext>
      </TranscriptControlsContext>
    </TranscriptScopeContext>
  );
}
