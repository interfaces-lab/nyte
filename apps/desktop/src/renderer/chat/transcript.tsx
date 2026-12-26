import type {
  ChatsLive,
  ChatsReply,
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
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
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
import type { MentionFile } from "../lib/use-folder-files.ts";
import type { FeedState } from "@nyte-ai/sdk/react";
import {
  firstUnread,
  messageSource,
  parseTimestampMs,
  promptSpans,
  runFailure,
  stepRowView,
  transcriptTurns,
  turnGroupKey,
  visitBoundary,
} from "@nyte-ai/sdk/view";
import { useWindowFocused } from "../lib/use-window-focused.ts";
import { CompactingMarker, CompactionMarker } from "./compaction-marker.tsx";
import { CutShort } from "./cut-short.tsx";
import { EarlierSteps } from "./earlier-steps.tsx";
import { FilesChangedCard } from "./files-changed-card.tsx";
import { FilesChangedSlot } from "./files-changed-slot.tsx";
import { transcriptStyles } from "./transcript.stylex.ts";
import { OpeningChat } from "./opening-chat.tsx";
import { FileOpenerContext, useFileOpener } from "../shared/open-file-context.ts";
import {
  TranscriptControlsContext,
  TranscriptScopeProvider,
  useTranscriptScope,
} from "./transcript-context.ts";
import type { TranscriptScope } from "./transcript-context.ts";
import type { OpenFile } from "../shared/open-file-context.ts";
import { MarkdownAnswer } from "./markdown-answer.tsx";
import type { MarkdownAnswerProps } from "./markdown-answer.tsx";
import { StepEntryView, StepGroupFactsView } from "./steps/group.tsx";
import { SubagentGroupView } from "./tools/subagent-call.tsx";
import { ReportLine } from "./report-line.tsx";
import { SentBy } from "./sent-by.tsx";
import { ToolCallView } from "./tools/tool-call.tsx";
import { ViewportInput } from "./scroll/viewport-input.tsx";
import type {
  Failure,
  MessageSource,
  PromptSpan,
  TurnGroup,
  TurnView,
  UserContent,
} from "@nyte-ai/sdk/view";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useTranscriptScroll } from "./scroll/use-transcript-scroll.ts";
import { UserMessageView } from "./user-message.tsx";
import { ShownCanvasesContext, shownCanvases } from "../canvas/canvas-context.ts";
import { TranscriptCanvasView } from "../canvas/transcript-canvas.tsx";
import { DockInput } from "./scroll/dock-input.tsx";
import type { TranscriptDock } from "./scroll/dock-input.tsx";
import type { MessageEditing, PendingActions } from "./user-message.tsx";
import { turnStyles as userMessageStyles } from "./user-message.stylex.ts";
import { TurnFailure } from "./turn-failure.tsx";
import { TurnObservation } from "./turn-observation.tsx";
import { useWholeText } from "./use-whole-text.ts";
import { UnreadDivider } from "./transcript-unread-view.tsx";
import { LiveTurn, RetryMarker } from "./live-turn.tsx";
import { useRevealHold } from "../lib/window-reveal.tsx";

const STOPPED: Failure = { class: "aborted", message: "" };

export interface TranscriptHandle {
  readonly follow: () => void;
}

export interface Steering {
  readonly onEdit: (item: StoreItem) => void;
  readonly onRemove: (item: StoreItem) => void;
  readonly editWaits: string | undefined;
}

export interface ChatTranscriptProps {
  readonly turns: readonly ChatsTurn[];
  readonly runs: readonly ChatsRunView[];
  readonly work: ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>>;
  readonly live?: ChatsLive;
  readonly readThrough?: StoreSequence;
  readonly steered?: readonly StoreItem[];
  readonly held?: boolean;
  /** Messages the server is slow to take. */
  readonly unsent?: readonly StoreItem[];
  readonly steering?: Steering;
  readonly cwd?: string;
  readonly files?: readonly MentionFile[];
  readonly loading?: boolean;
  readonly error?: string;
  readonly loadEarlier?: () => Promise<number>;
  readonly loadEarlierSteps?: (turn: IdEntry) => Promise<void>;
  readonly onRetry?: () => void;
  readonly ref?: Ref<TranscriptHandle>;
  readonly dock?: TranscriptDock;
  readonly messageEditing?: MessageEditing;
  readonly scope?: TranscriptScope;
  readonly onFork?: (entryId: IdEntry) => void;
  readonly onAtEnd?: (atEnd: boolean) => void;
  readonly onOpenChanges?: (path: string | null) => void;
  readonly onOpenFile?: OpenFile;
  readonly onOpenUrl?: (url: string) => void;
}

function TurnGroupView({
  group,
  running,
  answer,
  cwd,
  files,
  onOpenUrl,
}: {
  readonly group: TurnGroup;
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

  switch (group.kind) {
    case "step": {
      const view = stepRowView({ parts: group.parts, running });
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
      const calls = group.parts.flatMap((part) => (part.kind === "tool" ? [part] : []));
      const edits = calls.some((call) => (call.step?.more_edits ?? 0) > 0)
        ? []
        : calls.flatMap((call) => call.edits);
      return (
        <StepGroupFactsView
          facts={view.facts}
          cwd={cwd}
          added={edits.reduce((sum, edit) => sum + edit.added, 0)}
          removed={edits.reduce((sum, edit) => sum + edit.removed, 0)}
          running={running}
        />
      );
    }
    case "agents":
      return <SubagentGroupView calls={group.parts} parent={parent} />;
    case "response":
      return (
        <MarkdownAnswer
          markdown={group.parts.map((text) => text.markdown).join("\n\n")}
          parts={group.parts}
          streaming={group.parts.some((text) => text.live)}
          ended={answer !== undefined}
          latest={answer?.latest ?? false}
          atMs={answer?.atMs}
          workedMs={answer?.workedMs}
          readWhole={answer?.readWhole}
          files={files}
          onOpenFile={
            openFile === undefined ? undefined : (target) => openFile(target.path, target.lines)
          }
          onFork={answer?.onFork}
          onOpenUrl={onOpenUrl}
        />
      );
    case "part":
      if (group.part.kind === "tool") return <ToolCallView call={group.part} cwd={cwd} />;
      if (group.part.kind === "canvas") return <TranscriptCanvasView part={group.part} />;
      return group.part.kind === "compaction" ? (
        <CompactionMarker summary={group.part.markdown} />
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

function LeadRow({
  id,
  source,
  text,
  files = [],
  clipped,
  branch,
  waiting,
  actions,
  editing,
}: {
  readonly id: IdEntry;
  readonly source: MessageSource;
  readonly text: string;
  readonly files: UserContent["files"] | undefined;
  readonly clipped: boolean;
  readonly branch?: ChatsTurn["branch"];
  readonly waiting: "held" | "next" | undefined;
  readonly actions?: PendingActions;
  readonly editing: MessageEditing | undefined;
}): ReactElement | null {
  if (source.kind !== "owner" && source.kind !== "agent") {
    return (
      <div data-row-key={`prompt:${id}`} {...props(transcriptStyles.row)}>
        <ReportLine source={source} waiting={waiting} />
      </div>
    );
  }

  if (text === "" && files.length === 0) return null;
  const content = { text, files };
  const sender = source.kind === "agent" ? <SentBy model={source.model} /> : undefined;

  return (
    <div
      data-row-key={`prompt:${id}`}
      data-sticky-prompt={waiting === undefined ? "" : undefined}
      {...props(transcriptStyles.row, waiting === undefined && userMessageStyles.userSticky)}
    >
      {waiting === undefined ? (
        <UserMessageView
          content={content}
          sender={sender}
          entry={id}
          clipped={clipped}
          branch={branch}
          editing={editing}
        />
      ) : (
        <UserMessageView content={content} sender={sender} pending actions={actions} />
      )}
    </div>
  );
}

function TurnRows({
  shown,
  unread,
  loadEarlierSteps,
  cwd,
  files,
  readReply,
  cut,
  onFork,
  onOpenChanges,
  onOpenUrl,
}: {
  readonly shown: TurnView;
  readonly unread: string | undefined;
  readonly loadEarlierSteps: ((turn: IdEntry) => Promise<void>) | undefined;
  readonly cwd: string | undefined;
  readonly files: readonly MentionFile[] | undefined;
  readonly readReply: ((reply: ChatsReply) => Promise<string>) | undefined;
  readonly cut: (() => void) | undefined;
  readonly onFork: ((entryId: IdEntry) => void) | undefined;
  readonly onOpenChanges: ((path: string | null) => void) | undefined;
  readonly onOpenUrl: ((url: string) => void) | undefined;
}): ReactElement {
  const { turn, working, groups, reply, retry } = shown;
  const answer = turn.answer;
  const failure = !shown.lastOfRun
    ? undefined
    : shown.state === "stopped"
      ? STOPPED
      : runFailure(shown.run);
  const changes = shown.latest || !shown.lastOfRun ? undefined : shown.run?.changes;

  return (
    <>
      {loadEarlierSteps !== undefined && (
        <div data-row-key={`earlier:${turn.id}`} {...props(transcriptStyles.row)}>
          <EarlierSteps load={() => loadEarlierSteps(turn.id)} />
        </div>
      )}

      {(reply === undefined ? groups : [...groups, reply]).map((group, index) => {
        const key = turnGroupKey(group);

        return (
          <Fragment key={key}>
            {unread === (group === reply && answer !== undefined ? `answer:${answer.id}` : key) && (
              <UnreadDivider />
            )}
            <div data-row-key={key} {...props(transcriptStyles.row)}>
              <TurnGroupView
                group={group}
                running={
                  working &&
                  index === groups.length - 1 &&
                  (retry === undefined || shown.live.grouped)
                }
                answer={
                  group === reply && answer !== undefined && shown.state !== "running"
                    ? {
                        latest: shown.latest,
                        atMs: parseTimestampMs(answer.created_at) || undefined,
                        workedMs: shown.workedMs,
                        readWhole:
                          answer.clipped !== undefined && readReply !== undefined
                            ? () => readReply(answer)
                            : undefined,
                        onFork: onFork !== undefined ? () => onFork(answer.id) : undefined,
                      }
                    : undefined
                }
                cwd={cwd}
                files={files}
                onOpenUrl={onOpenUrl}
              />
            </div>
          </Fragment>
        );
      })}

      {cut !== undefined && (
        <div data-row-key={`cut:${turn.id}`} {...props(transcriptStyles.row)}>
          <CutShort onRetry={cut} />
        </div>
      )}

      {failure !== undefined && (
        <div data-row-key={`failure:${turn.id}`} {...props(transcriptStyles.row)}>
          <TurnFailure failure={failure} run={shown.run?.id} latest={shown.latest} />
        </div>
      )}

      {shown.lastOfRun && shown.run?.observation !== undefined && (
        <div data-row-key={`observation:${turn.id}`} {...props(transcriptStyles.row)}>
          <TurnObservation observation={shown.run.observation} latest={shown.latest} cwd={cwd} />
        </div>
      )}

      {changes !== undefined && changes.files.length > 0 && (
        <div data-row-key={`changes:${turn.id}`} {...props(transcriptStyles.row)}>
          <FilesChangedCard
            files={changes.files}
            more={changes.more}
            onOpenChanges={onOpenChanges}
          />
        </div>
      )}
    </>
  );
}

export function ChatTranscript({
  turns,
  runs,
  work,
  live,
  readThrough,
  steered = [],
  held = false,
  unsent = [],
  steering,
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
  onAtEnd,
  onOpenChanges,
  onOpenFile,
  onOpenUrl,
}: ChatTranscriptProps): ReactElement {
  const [mountedAll, setMountedAll] = useState(false);
  useRevealHold(loading);
  const {
    viewport,
    setViewport,
    content,
    dockHeight,
    onPresent,
    onResize,
    onHold,
    onReveal,
    onSelectionChange,
    onInput,
    onPress,
    onDock,
    onWheel,
    onPage,
    follow,
    earlierStalled,
    askEarlier,
    openedAtEnd,
    atEnd,
  } = useTranscriptScroll({
    chat: transcriptScope?.chatId,
    ready: !loading,
    dock: dock?.element ?? null,
    loadEarlier: mountedAll ? loadEarlier : undefined,
    onAtEnd,
  });

  useMountEffect(() => startTransition(() => setMountedAll(true)));

  const settleMounted = useEffectEvent(() => onResize());

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the turns mounted above the first ones grow the transcript, and it has to be back at its end in the commit that adds them
  useLayoutEffect(() => {
    if (mountedAll) settleMounted();
  }, [mountedAll]);

  useImperativeHandle(ref, () => ({ follow }), [follow]);

  const whole = useWholeText(transcriptScope?.readEntry, turns, work);
  const readReply = whole.reply;
  const cutShort = [...whole.failed].filter((key) => !whole.texts.has(key));
  const compacting = live?.items.some((item) => item.kind === "compaction") === true;

  const shownTurns = transcriptTurns({
    turns,
    runs,
    work,
    live,
    canvases: transcriptScope?.canvases?.byCall,
    drafts: transcriptScope?.canvases?.drafts,
    whole: whole.texts,
  });

  const everySpan = promptSpans(shownTurns);
  const working = shownTurns.at(-1)?.working === true;
  const [told, setTold] = useState({ working, message: "" });
  if (told.working !== working) {
    setTold({
      working,
      message: !working && shownTurns.at(-1)?.state === "completed" ? "Reply finished" : "",
    });
  }
  const spans = mountedAll || !openedAtEnd ? everySpan : lastScreens(everySpan);
  const latestTurn = shownTurns.at(-1);
  const changes = latestTurn?.run?.changes;

  const [visit, setVisit] = useState<number | null>();
  const looking = useWindowFocused() && atEnd;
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
    <TranscriptScopeProvider value={transcriptScope && { ...transcriptScope, openUrl: onOpenUrl }}>
      <TranscriptControlsContext value={{ hold: onHold, reveal: onReveal, follow }}>
        <FileOpenerContext value={onOpenFile}>
          <ShownCanvasesContext value={shownCanvases(shownTurns)}>
            <div data-testid="transcript" {...props(transcriptStyles.frame)}>
              <FileTypeIconSprite />
              <div role="status" {...props(srOnly)}>
                {told.message}
              </div>
              <div
                ref={setViewport}
                role="region"
                aria-label="Messages"
                tabIndex={-1}
                data-nyte-scrollport="balanced"
                {...props(
                  transcriptStyles.viewport,
                  dockHeight > 0 && transcriptStyles.docked(dockHeight),
                )}
              >
                <div ref={content} {...props(text.lg, transcriptStyles.column)}>
                  {loadEarlier !== undefined && mountedAll && (
                    <div data-row-key="earlier">
                      <Marker role="status" {...props(transcriptStyles.statusMarker)}>
                        {earlierStalled ? (
                          <Button variant="ghost" onClick={askEarlier}>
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

                  {loading && turns.length === 0 && error === undefined && <OpeningChat />}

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

                  {[
                    ...spans.map((span) => (
                      <section
                        key={span.id}
                        data-turn-id={span.id}
                        {...props(transcriptStyles.turn, span.joins && transcriptStyles.joinedTurn)}
                      >
                        {span.turns.map((shown) => {
                          const { turn } = shown;
                          const feed = work.get(turn.id);

                          return (
                            <Fragment key={turn.id}>
                              <LeadRow
                                id={turn.id}
                                source={shown.source}
                                text={turn.text ?? ""}
                                files={turn.files}
                                clipped={turn.clipped !== undefined}
                                branch={turn.branch}
                                waiting={undefined}
                                editing={messageEditing}
                              />
                              <TurnRows
                                shown={shown}
                                unread={
                                  shown.replies.some((reply) => reply.row === unread)
                                    ? unread
                                    : undefined
                                }
                                loadEarlierSteps={
                                  feed?.status === "ready" && feed.data.earlier !== undefined
                                    ? loadEarlierSteps
                                    : undefined
                                }
                                cwd={cwd}
                                files={files}
                                readReply={readReply}
                                onFork={onFork}
                                cut={
                                  cutShort.length > 0 &&
                                  (cutShort.includes(turn.answer?.id ?? "") ||
                                    shown.parts.some((part) => cutShort.includes(part.id)))
                                    ? whole.retry
                                    : undefined
                                }
                                onOpenChanges={onOpenChanges}
                                onOpenUrl={onOpenUrl}
                              />
                            </Fragment>
                          );
                        })}
                      </section>
                    )),
                    ...steered.map((item) => (
                      <section key={item.id} {...props(transcriptStyles.turn)}>
                        <Fragment key={item.id}>
                          <LeadRow
                            id={item.id}
                            source={messageSource(item)}
                            text={item.text}
                            files={item.files}
                            clipped={false}
                            waiting={held ? "held" : "next"}
                            actions={
                              steering && {
                                onEdit: () => steering.onEdit(item),
                                onRemove: () => steering.onRemove(item),
                                editWaits: steering.editWaits,
                              }
                            }
                            editing={undefined}
                          />
                        </Fragment>
                      </section>
                    )),
                    ...unsent.map((item) => (
                      <section key={item.id} {...props(transcriptStyles.turn)}>
                        <LeadRow
                          id={item.id}
                          source={messageSource(item)}
                          text={item.text}
                          files={item.files}
                          clipped={false}
                          waiting="next"
                          editing={undefined}
                        />
                        <div data-row-key={`unsent:${item.id}`} {...props(transcriptStyles.row)}>
                          <Marker role="status" {...props(transcriptStyles.statusMarker)}>
                            Not sent yet. Waiting for the server…
                          </Marker>
                        </div>
                      </section>
                    )),
                  ]}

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

                  {(latestTurn?.working === true ||
                    (changes !== undefined && changes.files.length > 0)) && (
                    <div
                      data-row-key="changes"
                      {...props(transcriptStyles.row, transcriptStyles.tailRow)}
                    >
                      <FilesChangedSlot
                        card={latestTurn?.working === true ? undefined : changes}
                        onOpenChanges={onOpenChanges}
                      />
                    </div>
                  )}

                  {!loading &&
                    error === undefined &&
                    turns.length === 0 &&
                    steered.length === 0 &&
                    unsent.length === 0 && (
                      <div {...props(text.base, transcriptStyles.emptyState)}>No messages yet.</div>
                    )}
                </div>
              </div>
              {viewport !== null && (
                <ViewportInput
                  viewport={viewport}
                  content={content}
                  onPresent={onPresent}
                  onResize={onResize}
                  onHold={onHold}
                  onInput={onInput}
                  onPress={onPress}
                  onSelectionChange={onSelectionChange}
                />
              )}
              {viewport !== null && dock !== undefined && (
                <DockInput
                  dock={dock}
                  onResize={(height) => {
                    flushSync(() => onDock(height));
                    onResize();
                  }}
                  onWheel={onWheel}
                  onPage={onPage}
                />
              )}
            </div>
          </ShownCanvasesContext>
        </FileOpenerContext>
      </TranscriptControlsContext>
    </TranscriptScopeProvider>
  );
}
