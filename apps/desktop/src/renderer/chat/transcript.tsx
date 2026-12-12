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
import type { FeedState } from "../feeds/use-feed.ts";
import { parseTimestampMs } from "../lib/format.ts";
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
import { failureNotice, showsTool } from "./tools/tool-words.ts";
import { StepEntryView, StepGroupFactsView } from "./steps/group.tsx";
import { runFailure, runState, stepMessages } from "./work-to-messages.ts";
import { SubagentGroupView } from "./tools/subagent-call.tsx";
import { ViewportInput } from "./scroll/viewport-input.tsx";
import { displayTranscriptParts } from "./turn-parts.ts";
import type { TranscriptDisplayPart } from "./turn-parts.ts";
import { changesRowView, stepRowView } from "./steps/view-kinds.ts";
import { useTranscriptScroll } from "./scroll/use-transcript-scroll.ts";
import { UserMessageView } from "./user-message.tsx";
import { TranscriptCanvasView } from "../canvas/transcript-canvas.tsx";
import type { MessageEditing } from "./user-message.tsx";
import { turnStyles as userMessageStyles } from "./user-message.stylex.ts";
import { RecoveryAction } from "./turn-recovery.tsx";
import { firstUnread, observeVisit } from "./transcript-unread.ts";
import type { Reply } from "./transcript-unread.ts";
import { UnreadDivider } from "./transcript-unread-view.tsx";
import { LiveTurn, RetryMarker, waitingLabel } from "./live-turn.tsx";
import type { LiveRowFacts } from "./live-turn.tsx";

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

function partKey(part: TranscriptDisplayPart): string {
  return part.kind === "part" ? part.message.id : `${part.kind}:${part.messages[0]?.id ?? ""}`;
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

export function ChatTranscript({
  turns,
  runs,
  work,
  live,
  readThrough,
  steered = [],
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

  const canvases = transcriptScope?.canvases;
  const runsById = new Map(runs.map((run) => [run.id, run]));
  const liveItems = live?.items ?? [];
  const lastTurn = turns.at(-1);
  const joinsTurn = lastTurn !== undefined && runState(runsById.get(lastTurn.run)) === "running";
  const steeredRows = steered.map((item) => (
    <div
      key={item.id}
      data-row-key={`steer:${item.id}`}
      {...props(transcriptStyles.steeredItem, userMessageStyles.userSticky)}
    >
      <UserMessageView content={{ text: item.text, files: item.files ?? [] }} pending />
    </div>
  ));

  const shownTurns = turns.map((turn, index) => {
    const latest = index === turns.length - 1;
    const run = runsById.get(turn.run);
    const state = runState(run);
    const working = latest && state === "running";
    const feed = work.get(turn.id);
    const steps = feed?.status === "ready" ? feed.data.steps : [];
    const messages =
      feed?.status === "ready"
        ? stepMessages({
            steps,
            live: working ? liveItems : [],
            answer: turn.answer?.id,
            run: state,
            canvases: canvases?.byCall,
          })
        : [];
    const parts = displayTranscriptParts(messages);
    const retry = working ? run?.retry : undefined;
    const inFlight = messages.some((message) =>
      message.partKind === "tool"
        ? message.state.phase === "running" && message.status.kind === "live"
        : message.status.kind === "live",
    );
    const agents = new Set(
      messages.flatMap((message) =>
        message.partKind === "tool" &&
        message.state.phase === "running" &&
        message.state.class.kind === "delegate" &&
        message.state.class.role === "task" &&
        message.state.class.child !== null
          ? [message.state.class.child]
          : [],
      ),
    );
    const liveRow: LiveRowFacts = {
      state: !working
        ? "idle"
        : parts.at(-1)?.kind === "step" && (retry === undefined || inFlight)
          ? "grouped"
          : "planning",
      planning: working && retry === undefined && !inFlight,
      newest: messages.at(-1)?.id,
      thought: undefined,
      waiting: working ? waitingLabel(run?.waiting, agents) : undefined,
    };
    const written = new Map(steps.map((step) => [step.key, Number(step.sequence)]));
    const replies: Reply[] = parts.flatMap((part) =>
      part.kind === "response"
        ? part.messages.map((message) => ({
            id: message.id,
            at: written.get(message.id) ?? Number.NaN,
            row: partKey(part),
          }))
        : [],
    );
    if (turn.answer !== undefined) {
      replies.push({
        id: turn.answer.id,
        at: Number(turn.answer.sequence),
        row: `answer:${turn.answer.id}`,
      });
    }
    return { turn, latest, run, working, parts, replies, retry, liveRow };
  });

  const [visit, setVisit] = useState<number | null>();
  const looking = useWindowFocused();
  const replies = shownTurns
    .flatMap((shown) => shown.replies)
    .filter((reply) => Number.isFinite(reply.at));
  const settled =
    !loading &&
    readThrough !== undefined &&
    turns.every((turn) => {
      const status = work.get(turn.id)?.status;
      return status === "ready" || status === "error";
    });
  const opened = !settled
    ? undefined
    : visit === undefined
      ? readThrough === "0"
        ? null
        : Number(readThrough)
      : visit;
  const observed = opened === undefined ? visit : observeVisit(opened, looking, replies);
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

                {shownTurns.map(({ turn, latest, run, working, parts, retry, liveRow }, index) => {
                  const lastOfRun = turns[index + 1]?.run !== turn.run;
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
                  const changes = latest
                    ? changesRowView({
                        state: working ? "pending" : "ready",
                        files: run?.changes?.files ?? [],
                      })
                    : null;

                  return (
                    <section key={turn.id} data-turn-id={turn.id} {...props(transcriptStyles.turn)}>
                      {((turn.text !== undefined && turn.text !== "") ||
                        (turn.files ?? []).length > 0) && (
                        <div
                          data-row-key={`prompt:${turn.id}`}
                          {...props(transcriptStyles.row, userMessageStyles.userSticky)}
                        >
                          <UserMessageView
                            content={{ text: turn.text ?? "", files: turn.files ?? [] }}
                            entry={turn.id}
                            clipped={turn.clipped !== undefined}
                            editing={turn.from === undefined ? messageEditing : undefined}
                          />
                        </div>
                      )}

                      {parts.map((part, partIndex) => (
                        <Fragment key={partKey(part)}>
                          {unread === partKey(part) && <UnreadDivider />}
                          <div data-row-key={partKey(part)} {...props(transcriptStyles.row)}>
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

                      {working && steeredRows}

                      {retry !== undefined && (
                        <div data-row-key="retry" {...props(transcriptStyles.row)}>
                          <RetryMarker retry={retry} />
                        </div>
                      )}

                      {working && (
                        <div data-row-key="live" {...props(transcriptStyles.row)}>
                          <LiveTurn live={liveRow} />
                        </div>
                      )}

                      {changes !== null && (
                        <div data-row-key="changes" {...props(transcriptStyles.row)}>
                          <FilesChangedSlot
                            view={changes}
                            onOpenChanges={onOpenChanges}
                            loadPatch={loadPatch}
                          />
                        </div>
                      )}
                    </section>
                  );
                })}

                {!joinsTurn && steeredRows}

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
