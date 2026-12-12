import type {
  ChatsLive,
  ChatsRunView,
  ChatsTurn,
  ChatsWorkChange,
  IdEntry,
  StoreItem,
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
import { useImperativeHandle } from "react";
import type { ReactElement, Ref } from "react";
import type { MentionFile } from "../composer/mention-files.ts";
import type { FeedState } from "../feeds/use-feed.ts";
import { parseTimestampMs } from "../lib/format.ts";
import { Prose } from "../shared/prose.tsx";
import { ChangesFooter } from "./changes-footer.tsx";
import { transcriptStyles } from "./chat-transcript.stylex.ts";
import { FileOpenerContext, useFileOpener } from "./file-opener.ts";
import { TranscriptControlsContext, TranscriptScopeContext } from "./transcript-scope.ts";
import type { TranscriptScope } from "./transcript-scope.ts";
import type { OpenFile } from "./file-opener.ts";
import { MarkdownAnswer } from "./markdown-answer.tsx";
import { failureNotice, showsTool } from "./presentation.ts";
import { StepEntryView, StepGroupFactsView } from "./step-group.tsx";
import { runFailure, runState, stepMessages } from "./step-messages.ts";
import { ToolCallView } from "./tools/tool-call.tsx";
import { ViewportInput } from "./transcript-input.tsx";
import { displayTranscriptParts } from "./transcript-presentation.ts";
import type { StepMessage, TranscriptDisplayPart } from "./transcript-presentation.ts";
import { changesRowView, stepRowView } from "./transcript-row-views.ts";
import { useTranscriptScroll } from "./use-transcript-scroll.ts";
import { UserMessageView } from "./user-message.tsx";
import type { MessageEditing } from "./user-message.tsx";
import { turnStyles as userMessageStyles } from "./user-message.stylex.ts";

export interface TranscriptHandle {
  /** Rule 2: sending follows the end. */
  readonly follow: () => void;
}

export interface ChatTranscriptProps {
  readonly turns: readonly ChatsTurn[];
  readonly runs: readonly ChatsRunView[];
  readonly work: ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>>;
  readonly live?: ChatsLive;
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

function stepChanges(messages: readonly StepMessage[]): {
  readonly added: number;
  readonly removed: number;
} {
  let added = 0;
  let removed = 0;

  for (const message of messages) {
    if (showsTool(message) && message.state.phase === "settled" && message.state.changes !== null) {
      added += message.state.changes.added;
      removed += message.state.changes.removed;
    }
  }

  return { added, removed };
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
      const { added, removed } = stepChanges(part.messages);
      return (
        <StepGroupFactsView
          facts={view.facts}
          cwd={cwd}
          added={added}
          removed={removed}
          running={running}
        />
      );
    }
    case "agents":
      return (
        <>
          {part.messages.map((message) => (
            <ToolCallView key={message.id} message={message} cwd={cwd} />
          ))}
        </>
      );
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

  const runsById = new Map(runs.map((run) => [run.id, run]));
  const liveItems = live?.items ?? [];
  const retrying = liveItems.find((item) => item.kind === "retry")?.text;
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

  return (
    <TranscriptScopeContext value={transcriptScope}>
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

                {turns.map((turn, index) => {
                  const latest = index === turns.length - 1;
                  const lastOfRun = turns[index + 1]?.run !== turn.run;
                  const run = runsById.get(turn.run);
                  const state = runState(run);
                  const working = latest && state === "running";
                  const feed = work.get(turn.id);
                  const messages =
                    feed?.status === "ready"
                      ? stepMessages({
                          steps: feed.data.steps,
                          live: working ? liveItems : [],
                          answer: turn.answer?.id,
                          run: state,
                        })
                      : [];
                  const parts = displayTranscriptParts(messages);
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
                      {turn.text !== undefined && turn.text !== "" && (
                        <div
                          data-row-key={`prompt:${turn.id}`}
                          {...props(transcriptStyles.row, userMessageStyles.userSticky)}
                        >
                          <UserMessageView
                            content={{ text: turn.text, files: turn.files ?? [] }}
                            entry={turn.id}
                            clipped={turn.clipped !== undefined}
                            editing={turn.from === undefined ? messageEditing : undefined}
                          />
                        </div>
                      )}

                      {parts.map((part, partIndex) => (
                        <div
                          key={partKey(part)}
                          data-row-key={partKey(part)}
                          {...props(transcriptStyles.row)}
                        >
                          <TurnPart
                            part={part}
                            running={working && partIndex === parts.length - 1}
                            cwd={cwd}
                            files={files}
                            onOpenUrl={onOpenUrl}
                          />
                        </div>
                      ))}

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
                          </Marker>
                        </div>
                      )}

                      {working && steeredRows}

                      {changes !== null && (
                        <div data-row-key="changes" {...props(transcriptStyles.row)}>
                          <ChangesFooter
                            view={changes}
                            onOpenChanges={onOpenChanges}
                            loadPatch={loadPatch}
                          />
                        </div>
                      )}
                    </section>
                  );
                })}

                {retrying !== undefined && retrying !== "" && (
                  <Marker role="status" {...props(transcriptStyles.retryingMarker)}>
                    <MarkerContent {...props(transcriptStyles.shimmerText)}>
                      {retrying}
                    </MarkerContent>
                  </Marker>
                )}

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
