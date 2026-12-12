import type {
  ChatsLive,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  IdEntry,
  StoreItem,
} from "@nyte-ai/sdk/server";
import { Marker, MarkerContent } from "@nyte-ai/ui/marker";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { parseTimestampMs, runIsActive } from "../lib/format.ts";
import type { ProseFileTarget } from "../shared/prose.tsx";
import { transcriptStyles } from "./chat-transcript.stylex.ts";
import { FilesChangedCard } from "./files-changed-card.tsx";
import { MarkdownAnswer } from "./markdown-answer.tsx";
import { UserMessage } from "./user-message.tsx";
import { WorkSummary } from "./work-summary.tsx";

interface FailureNotice {
  readonly kind: "stopped" | "failed";
  readonly text: string;
}

const NOTICE_LIMIT = 180;

function failureNoticeForRun(run: ChatsRunView): FailureNotice | undefined {
  if (run.status === "stopped") {
    return { kind: "stopped", text: "Run stopped." };
  }
  if (run.status !== "failed" && (run.error === undefined || run.error === "")) {
    return undefined;
  }

  const raw = run.error ?? "";
  const lower = raw.toLowerCase();

  if (
    lower.includes("context window") ||
    lower.includes("context length") ||
    lower.includes("too many tokens")
  ) {
    return { kind: "failed", text: "This chat no longer fits the model's context window." };
  }
  if (
    lower.includes("unauthorized") ||
    lower.includes("authentication") ||
    lower.includes("sign-in") ||
    lower.includes("invalid api key")
  ) {
    return { kind: "failed", text: "The provider rejected the sign-in." };
  }
  if (
    lower.includes("quota") ||
    lower.includes("billing") ||
    lower.includes("insufficient_quota")
  ) {
    return { kind: "failed", text: "Provider quota reached." };
  }
  if (lower.includes("rate limit") || lower.includes("429")) {
    return { kind: "failed", text: "Rate limit reached. Try again shortly." };
  }
  if (lower.includes("overloaded") || lower.includes("529")) {
    return { kind: "failed", text: "The model is temporarily unavailable. Try again shortly." };
  }

  const line = raw.replaceAll(/\s+/gu, " ").trim();
  if (line === "") return { kind: "failed", text: "Request failed." };
  return {
    kind: "failed",
    text: line.length <= NOTICE_LIMIT ? line : `${line.slice(0, NOTICE_LIMIT - 1).trimEnd()}…`,
  };
}

export interface ChatTranscriptProps {
  readonly turns: readonly ChatsTurn[];
  readonly runs: readonly ChatsRunView[];
  readonly live?: ChatsLive;
  readonly steered?: readonly StoreItem[];
  readonly workByTurn?: ReadonlyMap<IdEntry, readonly ChatsStep[]>;
  readonly cwd?: string;
  readonly loading?: boolean;
  readonly error?: string;
  readonly onExpandWork?: (turnId: IdEntry) => void;
  readonly onEditTurn?: (turnId: IdEntry, nextText: string) => Promise<void>;
  readonly onSwitchBranch?: (turnId: IdEntry, direction: -1 | 1) => void;
  readonly onFork?: (entryId: IdEntry) => void;
  readonly onOpenChanges?: (path: string | null) => void;
  readonly onOpenFile?: (target: ProseFileTarget) => void;
  readonly onOpenUrl?: (url: string) => void;
}

export function ChatTranscript({
  turns,
  runs,
  live,
  steered = [],
  workByTurn,
  cwd,
  loading = false,
  error,
  onExpandWork,
  onEditTurn,
  onSwitchBranch,
  onFork,
  onOpenChanges,
  onOpenFile,
  onOpenUrl,
}: ChatTranscriptProps): ReactElement {
  const runsById = new Map(runs.map((run) => [run.id, run]));
  const liveItems = live?.items ?? [];
  const liveText = liveItems
    .filter((item) => item.kind === "text")
    .map((item) => item.text)
    .join("");
  const hasLiveActivity = liveItems.some(
    (item) => item.kind === "thinking" || item.kind === "tool",
  );
  const retrying = liveItems.find((item) => item.kind === "retry")?.text;

  return (
    <div data-testid="transcript" {...props(transcriptStyles.frame)}>
      <div
        role="region"
        aria-label="Messages"
        tabIndex={-1}
        data-nyte-scrollport="balanced"
        {...props(transcriptStyles.viewport)}
      >
        <div {...props(text.lg, transcriptStyles.column)}>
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
            const active = latest && runIsActive(run);
            const steps = workByTurn?.get(turn.id);
            const durationMs =
              run?.ended_at !== undefined
                ? Math.max(0, parseTimestampMs(run.ended_at) - parseTimestampMs(run.created_at))
                : undefined;
            const hasWork =
              (turn.work.calls ?? 0) > 0 ||
              (turn.work.steps ?? 0) > 0 ||
              (steps !== undefined && steps.length > 0) ||
              (active && hasLiveActivity);
            const answer = turn.answer;
            const answerAtMs =
              answer === undefined
                ? undefined
                : parseTimestampMs(answer.created_at) ||
                  parseTimestampMs(run?.ended_at) ||
                  parseTimestampMs(run?.created_at) ||
                  undefined;
            const failure = lastOfRun && run !== undefined ? failureNoticeForRun(run) : undefined;
            const changes = lastOfRun ? run?.changes : undefined;

            return (
              <section key={turn.id} data-turn-id={turn.id} {...props(transcriptStyles.turn)}>
                {turn.text !== undefined && turn.text !== "" && (
                  <UserMessage
                    text={turn.text}
                    branch={turn.branch}
                    onSwitchBranch={
                      onSwitchBranch !== undefined
                        ? (direction) => onSwitchBranch(turn.id, direction)
                        : undefined
                    }
                    onEdit={
                      onEditTurn !== undefined
                        ? (nextText) => onEditTurn(turn.id, nextText)
                        : undefined
                    }
                  />
                )}

                {hasWork && (
                  <WorkSummary
                    turn={turn}
                    running={active}
                    steps={steps}
                    durationMs={durationMs}
                    onExpand={onExpandWork !== undefined ? () => onExpandWork(turn.id) : undefined}
                  />
                )}

                {answer !== undefined ? (
                  <MarkdownAnswer
                    markdown={answer.text}
                    streaming={false}
                    latest={latest}
                    atMs={answerAtMs}
                    workedMs={durationMs}
                    cwd={cwd}
                    onFork={onFork !== undefined ? () => onFork(answer.id) : undefined}
                    onOpenFile={onOpenFile}
                    onOpenUrl={onOpenUrl}
                  />
                ) : (
                  latest &&
                  liveText !== "" && (
                    <MarkdownAnswer
                      markdown={liveText}
                      streaming
                      latest
                      cwd={cwd}
                      onOpenFile={onOpenFile}
                      onOpenUrl={onOpenUrl}
                    />
                  )
                )}

                {failure !== undefined && (
                  <Marker
                    role={failure.kind === "failed" ? "alert" : "status"}
                    {...props(
                      transcriptStyles.statusMarker,
                      failure.kind === "failed" && intent.danger,
                    )}
                  >
                    {failure.text}
                  </Marker>
                )}

                {changes !== undefined && changes.files.length > 0 && (
                  <FilesChangedCard
                    files={changes.files}
                    more={changes.more}
                    onOpenChanges={onOpenChanges}
                  />
                )}
              </section>
            );
          })}

          {retrying !== undefined && retrying !== "" && (
            <Marker role="status" {...props(transcriptStyles.retryingMarker)}>
              <MarkerContent {...props(transcriptStyles.shimmerText)}>{retrying}</MarkerContent>
            </Marker>
          )}

          {steered.map((item) => (
            <div key={item.id} {...props(transcriptStyles.steeredItem)}>
              <UserMessage text={item.text} pending />
            </div>
          ))}

          {!loading && error === undefined && turns.length === 0 && steered.length === 0 && (
            <div {...props(text.base, transcriptStyles.emptyState)}>No messages yet.</div>
          )}
        </div>
      </div>
    </div>
  );
}
