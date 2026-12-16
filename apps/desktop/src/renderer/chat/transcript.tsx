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
import { Loader } from "@nyte-ai/ui/loader";
import { Marker, MarkerContent, MarkerIcon } from "@nyte-ai/ui/marker";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import {
  Fragment,
  startTransition,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useState,
} from "react";
import type { ReactElement, Ref } from "react";
import { flushSync } from "react-dom";
import type { MentionFile } from "../feeds/use-folder-files.ts";
import type { FeedState } from "@nyte-ai/sdk/react";
import {
  changesRowView,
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
import { CompactingMarker, CompactionMarker } from "./compaction-marker.tsx";
import { EarlierSteps } from "./earlier-steps.tsx";
import { FilesChangedSlot } from "./files-changed-slot.tsx";
import { transcriptStyles } from "./transcript.stylex.ts";
import { StepsPlaceholder, TranscriptSkeleton } from "./transcript-skeleton.tsx";
import { FileOpenerContext, useFileOpener } from "./open-file-context.ts";
import {
  TranscriptControlsContext,
  TranscriptScopeContext,
  useTranscriptScope,
} from "./transcript-context.ts";
import type { TranscriptScope } from "./transcript-context.ts";
import type { OpenFile } from "./open-file-context.ts";
import { MarkdownAnswer } from "./markdown-answer.tsx";
import type { MarkdownAnswerProps } from "./markdown-answer.tsx";
import { StepEntryView, StepGroupFactsView } from "./steps/group.tsx";
import { SubagentGroupView } from "./tools/subagent-call.tsx";
import { ReportLine } from "./report-line.tsx";
import { ToolCallView } from "./tools/tool-call.tsx";
import { ViewportInput } from "./scroll/viewport-input.tsx";
import type {
  Failure,
  MessageSource,
  PromptSpan,
  TranscriptDisplayPart,
  TurnView,
  UserContent,
} from "@nyte-ai/sdk/view";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useTranscriptScroll } from "./scroll/use-transcript-scroll.ts";
import { UserMessageView } from "./user-message.tsx";
import { TranscriptCanvasView } from "../canvas/transcript-canvas.tsx";
import { DockInput } from "./scroll/dock-input.tsx";
import type { TranscriptDock } from "./scroll/dock-input.tsx";
import type { MessageEditing } from "./user-message.tsx";
import { turnStyles as userMessageStyles } from "./user-message.stylex.ts";
import { TurnFailure } from "./turn-failure.tsx";
import { useWholeText } from "./use-whole-text.ts";
import { UnreadDivider } from "./transcript-unread-view.tsx";
import { LiveTurn, RetryMarker } from "./live-turn.tsx";

const STOPPED: Failure = { class: "aborted", message: "" };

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
  /** Reads the next steps before the ones held for a turn whose work has `earlier`. */
  readonly loadEarlierSteps?: (turn: IdEntry) => Promise<void>;
  /** Opens the chat again after it couldn't load. */
  readonly onRetry?: () => void;
  readonly ref?: Ref<TranscriptHandle>;
  /** The composer dock over the transcript's end: the transcript ends above its composer. */
  readonly dock?: TranscriptDock;
  readonly messageEditing?: MessageEditing;
  readonly scope?: TranscriptScope;
  readonly onFork?: (entryId: IdEntry) => void;
  readonly onOpenChanges?: (path: string | null) => void;
  readonly onOpenFile?: OpenFile;
  readonly onOpenUrl?: (url: string) => void;
  readonly loadPatch?: (path: string) => Promise<string>;
}

function TurnPart({
  part,
  running,
  answer,
  cwd,
  files,
  onOpenUrl,
}: {
  readonly part: TranscriptDisplayPart;
  readonly running: boolean;
  readonly answer:
    | Pick<MarkdownAnswerProps, "latest" | "atMs" | "workedMs" | "readWhole" | "onFork">
    | undefined;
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
        <MarkdownAnswer
          markdown={part.messages.map((message) => message.state.markdown).join("\n\n")}
          streaming={part.messages.some((message) => message.status.kind === "live")}
          ended={answer !== undefined}
          latest={answer?.latest ?? false}
          atMs={answer?.atMs}
          workedMs={answer?.workedMs}
          readWhole={answer?.readWhole}
          cwd={cwd}
          files={files}
          onOpenFile={
            openFile === undefined ? undefined : (target) => openFile(target.path, target.lines)
          }
          onFork={answer?.onFork}
          onOpenUrl={onOpenUrl}
        />
      );
    case "part":
      if (part.message.partKind === "tool") {
        return <ToolCallView message={part.message} cwd={cwd} />;
      }
      if (part.message.partKind === "canvas") {
        return <TranscriptCanvasView view={part.message.state} />;
      }
      return part.message.partKind === "compaction" ? (
        <CompactionMarker summary={part.message.state.markdown} />
      ) : null;
  }
}

const FIRST_CHARS = 2400;

function lastScreens(spans: readonly PromptSpan[]): readonly PromptSpan[] {
  let from = spans.length;
  let chars = 0;

  while (from > 0 && chars < FIRST_CHARS) {
    from -= 1;
    for (const { turn } of spans[from]?.turns ?? []) {
      chars += (turn.text?.length ?? 0) + (turn.answer?.text.length ?? 0);
    }
  }

  return spans.slice(from);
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
  loadEarlierSteps,
  onRetry,
  ref,
  dock,
  messageEditing,
  scope: transcriptScope,
  onFork,
  onOpenChanges,
  onOpenFile,
  onOpenUrl,
  loadPatch,
}: ChatTranscriptProps): ReactElement {
  const [mountedAll, setMountedAll] = useState(false);
  const scroll = useTranscriptScroll({
    chat: transcriptScope?.chatId,
    ready: !loading,
    dock: dock?.element ?? null,
    loadEarlier: mountedAll ? loadEarlier : undefined,
  });

  useMountEffect(() => startTransition(() => setMountedAll(true)));

  const settleMounted = useEffectEvent(() => scroll.onResize());

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the turns mounted above the first ones grow the transcript, and it has to be back at its end in the commit that adds them
  useLayoutEffect(() => {
    if (mountedAll) settleMounted();
  }, [mountedAll]);

  useImperativeHandle(ref, () => ({ follow: scroll.follow }), [scroll.follow]);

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
            <UserMessageView content={content} pending />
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

  const whole = useWholeText(transcriptScope?.readEntry, turns, work);
  const readReply = whole.reply;
  const compacting = live?.items.some((item) => item.kind === "compaction") === true;

  const shownTurns = transcriptTurns({
    turns,
    runs,
    work,
    live,
    canvases: transcriptScope?.canvases?.byCall,
    whole: whole.texts,
  });

  const everySpan = promptSpans(shownTurns);
  const spans = mountedAll || !scroll.openedAtEnd ? everySpan : lastScreens(everySpan);
  const latestTurn = shownTurns.at(-1);
  const changes =
    latestTurn === undefined
      ? null
      : changesRowView({
          state: latestTurn.working ? "pending" : "ready",
          files: latestTurn.run?.changes?.files ?? [],
          more: latestTurn.run?.changes?.more ?? 0,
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
      <TranscriptControlsContext value={{ hold: scroll.onHold, reveal: scroll.onReveal }}>
        <FileOpenerContext value={onOpenFile}>
          <div data-testid="transcript" {...props(transcriptStyles.frame)}>
            <FileTypeIconSprite />
            <div
              ref={scroll.setViewport}
              role="region"
              aria-label="Messages"
              tabIndex={-1}
              data-nyte-scrollport="balanced"
              {...props(
                transcriptStyles.viewport,
                scroll.dockHeight > 0 && transcriptStyles.docked(scroll.dockHeight),
              )}
            >
              <div ref={scroll.content} {...props(text.lg, transcriptStyles.column)}>
                {loadEarlier !== undefined && mountedAll && (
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

                {loading && turns.length === 0 && error === undefined && <TranscriptSkeleton />}

                {error !== undefined && (
                  <Marker
                    role="alert"
                    title={error}
                    {...props(transcriptStyles.statusMarker, intent.danger)}
                  >
                    Couldn’t load this chat.
                    {onRetry !== undefined && (
                      <>
                        {" "}
                        <Button variant="ghost" onClick={onRetry}>
                          Try Again
                        </Button>
                      </>
                    )}
                  </Marker>
                )}

                {spanSections(spans, steered, (shown) => {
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

                  const { turn, source, latest, run, working, parts, reply, retry, lastOfRun } =
                    shown;
                  const liveRow = shown.live;
                  const answer = turn.answer;
                  const steps = work.get(turn.id);
                  const failure = !lastOfRun
                    ? undefined
                    : shown.state === "stopped"
                      ? STOPPED
                      : runFailure(run);

                  return (
                    <Fragment key={turn.id}>
                      {leadRow(
                        turn.id,
                        source,
                        { text: turn.text ?? "", files: turn.files ?? [] },
                        { clipped: turn.clipped !== undefined },
                      )}

                      {loadEarlierSteps !== undefined &&
                        steps?.status === "ready" &&
                        steps.data.earlier !== undefined && (
                          <div data-row-key={`earlier:${turn.id}`} {...props(transcriptStyles.row)}>
                            <EarlierSteps load={() => loadEarlierSteps(turn.id)} />
                          </div>
                        )}

                      {!shown.loaded && (turn.work.calls ?? 0) > 0 && (
                        <div data-row-key={`steps:${turn.id}`} {...props(transcriptStyles.row)}>
                          <StepsPlaceholder />
                        </div>
                      )}

                      {(reply === undefined ? parts : [...parts, reply]).map((part, partIndex) => (
                        <Fragment key={transcriptPartKey(part)}>
                          {unread ===
                            (part === reply && answer !== undefined
                              ? `answer:${answer.id}`
                              : transcriptPartKey(part)) && <UnreadDivider />}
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
                              answer={
                                part === reply && answer !== undefined && shown.state !== "running"
                                  ? {
                                      latest,
                                      atMs: parseTimestampMs(answer.created_at) || undefined,
                                      workedMs: shown.workedMs,
                                      readWhole:
                                        answer.clipped !== undefined && readReply !== undefined
                                          ? () => readReply(answer)
                                          : undefined,
                                      onFork:
                                        onFork !== undefined ? () => onFork(answer.id) : undefined,
                                    }
                                  : undefined
                              }
                              cwd={cwd}
                              files={files}
                              onOpenUrl={onOpenUrl}
                            />
                          </div>
                        </Fragment>
                      ))}

                      {failure !== undefined && (
                        <div data-row-key={`failure:${turn.id}`} {...props(transcriptStyles.row)}>
                          <TurnFailure failure={failure} />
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
                    {compacting ? <CompactingMarker /> : <LiveTurn live={latestTurn.live} />}
                  </div>
                )}

                {compacting && latestTurn?.working !== true && (
                  <div
                    data-row-key="compacting"
                    {...props(transcriptStyles.row, transcriptStyles.tailRow)}
                  >
                    <CompactingMarker />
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
                onSelectionChange={scroll.onSelectionChange}
              />
            )}
            {scroll.viewport !== null && dock !== undefined && (
              <DockInput
                dock={dock}
                onResize={(height) => {
                  flushSync(() => scroll.onDock(height));
                  scroll.onResize();
                }}
                onWheel={scroll.onWheel}
                onPage={scroll.onPage}
              />
            )}
          </div>
        </FileOpenerContext>
      </TranscriptControlsContext>
    </TranscriptScopeContext>
  );
}
