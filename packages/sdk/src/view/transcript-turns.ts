import type {
  CanvasView,
  ChatsLive,
  ChatsRetry,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  ChatsWaiting,
  IdChat,
  IdEntry,
  StoreEnd,
} from "../server/client.ts";
import type { Reply } from "./transcript-unread.ts";
import { displayTranscriptParts } from "./turn-parts.ts";
import type { TranscriptDisplayPart } from "./turn-parts.ts";
import { runState, stepMessages } from "./work-to-messages.ts";
import type { Message, RunState } from "./work-to-messages.ts";

/** A turn's steps as a work feed holds them: read, still loading, or failed to read. */
export type TurnSteps =
  | { readonly status: "ready"; readonly data: { readonly steps: readonly ChatsStep[] } }
  | { readonly status: "idle" | "loading" | "error" };

/** Whether the working turn's live row shows, and whether its last step group leads it. */
export type LiveRowState = "idle" | "planning" | "grouped";

/** What the working turn's live row reads. */
export interface LiveRowFacts {
  readonly state: LiveRowState;
  /** The run thinks between steps: nothing it writes or calls is in flight. */
  readonly planning: boolean;
  /** The newest message's id, so the planning clock starts again when one lands. */
  readonly newest: string | undefined;
  readonly thought: string | undefined;
  /** What the run says it waits on, while it waits. */
  readonly waiting: string | undefined;
}

/**
 * Whose words a message is: the owner's own, a subagent's report with how the run that wrote it
 * ended, or the owner's answer to a question the agent had stopped waiting on.
 */
export type MessageSource =
  | { readonly kind: "owner" }
  | { readonly kind: "report"; readonly from: IdChat; readonly end: StoreEnd | undefined }
  | { readonly kind: "answer"; readonly question: string };

/** Reads the source of a turn's message, or of one still waiting in the inbox. */
export function messageSource(message: Pick<ChatsTurn, "from" | "end" | "answers">): MessageSource {
  if (message.from !== undefined) return { kind: "report", from: message.from, end: message.end };

  if (message.answers !== undefined) return { kind: "answer", question: message.answers.question };

  return { kind: "owner" };
}

/** One turn as the transcript lays it out; see {@linkcode transcriptTurns}. */
export interface TurnView {
  readonly turn: ChatsTurn;
  /** Whose message opens it: only the owner's own is a prompt. */
  readonly source: MessageSource;
  /**
   * Its message landed in the run of the turn before it, as a steer or a report taken mid-run
   * does, so it continues that turn and opens none of its own.
   */
  readonly joins: boolean;
  readonly latest: boolean;
  readonly run: ChatsRunView | undefined;
  readonly state: RunState;
  /** The latest turn, while its run goes. */
  readonly working: boolean;
  /** Whether its steps were read, or failed to read; until then `parts` is empty. */
  readonly loaded: boolean;
  readonly messages: readonly Message[];
  readonly parts: readonly TranscriptDisplayPart[];
  /** The turn's replies with the sequence each was written at, for the unread divider. */
  readonly replies: readonly Reply[];
  /** The provider error the working run waits out before it tries again. */
  readonly retry: ChatsRetry | undefined;
  readonly live: LiveRowFacts;
  /** Whether it is the last turn of its run, where the run's failure shows. */
  readonly lastOfRun: boolean;
}

/** What {@linkcode transcriptTurns} reads: a chat's turns, their runs, steps and live items. */
export interface TranscriptInput {
  readonly turns: readonly ChatsTurn[];
  readonly runs: readonly ChatsRunView[];
  readonly work: ReadonlyMap<IdEntry, TurnSteps>;
  readonly live: ChatsLive | undefined;
  /** The chat's canvases by the call that first drew each. */
  readonly canvases?: ReadonlyMap<string, CanvasView>;
}

/**
 * What the run says it waits on, as the live row reads it. A subagent whose delegate call is still
 * running shows in its agents row instead.
 */
export function waitingLabel(
  waiting: ChatsWaiting | undefined,
  shown: ReadonlySet<string>,
): string | undefined {
  switch (waiting?.on) {
    case "owner":
      return "Waiting for your answer";
    case "subagent":
      return waiting.chat !== undefined && shown.has(waiting.chat)
        ? undefined
        : `Waiting on ${waiting.title ?? "subagent"}`;
    case undefined:
      return undefined;
  }
}

/** A display part's key, stable while the part grows. */
export function transcriptPartKey(part: TranscriptDisplayPart): string {
  return part.kind === "part" ? part.message.id : `${part.kind}:${part.messages[0]?.id ?? ""}`;
}

function inFlight(message: Message): boolean {
  return message.partKind === "tool"
    ? message.state.phase === "running" && message.status.kind === "live"
    : message.status.kind === "live";
}

function runningTasks(messages: readonly Message[]): ReadonlySet<string> {
  return new Set(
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
}

/**
 * Each turn's messages, display parts, replies and live row. Only the latest turn takes the live
 * items, and only while its run goes.
 */
export function transcriptTurns({
  turns,
  runs,
  work,
  live,
  canvases,
}: TranscriptInput): readonly TurnView[] {
  const runsById = new Map(runs.map((run) => [run.id, run]));
  const liveItems = live?.items ?? [];

  return turns.map((turn, index): TurnView => {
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
            canvases,
          })
        : [];
    const parts = displayTranscriptParts(messages);
    const retry = working ? run?.retry : undefined;
    const busy = messages.some(inFlight);

    const written = new Map(steps.map((step) => [step.key, Number(step.sequence)]));
    const replies: Reply[] = parts.flatMap((part) =>
      part.kind === "response"
        ? part.messages.map((message) => ({
            id: message.id,
            at: written.get(message.id) ?? Number.NaN,
            row: transcriptPartKey(part),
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

    return {
      turn,
      source: messageSource(turn),
      joins: turns[index - 1]?.run === turn.run,
      latest,
      run,
      state,
      working,
      loaded: feed?.status === "ready" || feed?.status === "error",
      messages,
      parts,
      replies,
      retry,
      lastOfRun: turns[index + 1]?.run !== turn.run,
      live: {
        state: !working
          ? "idle"
          : parts.at(-1)?.kind === "step" && (retry === undefined || busy)
            ? "grouped"
            : "planning",
        planning: working && retry === undefined && !busy,
        newest: messages.at(-1)?.id,
        thought: undefined,
        waiting: working ? waitingLabel(run?.waiting, runningTasks(messages)) : undefined,
      },
    };
  });
}

/**
 * A message with the turns it heads on screen: its own, then those of the reports and late
 * answers that landed in its run after it. An owner's prompt sticks while its span is in view.
 */
export interface PromptSpan {
  /** The turn that opens it. */
  readonly id: IdEntry;
  /** Its opening turn continues the turn before it; see {@linkcode TurnView.joins}. */
  readonly joins: boolean;
  readonly turns: readonly TurnView[];
}

/**
 * Cuts the turns into {@linkcode PromptSpan}s. A steer that lands mid-run opens its own, so it
 * takes over from the turn's earlier prompt; a report or late answer that lands mid-run doesn't.
 */
export function promptSpans(views: readonly TurnView[]): readonly PromptSpan[] {
  const spans: { readonly id: IdEntry; readonly joins: boolean; readonly turns: TurnView[] }[] = [];

  for (const view of views) {
    const open = spans.at(-1);

    if (open !== undefined && view.joins && view.source.kind !== "owner") open.turns.push(view);
    else spans.push({ id: view.turn.id, joins: view.joins, turns: [view] });
  }

  return spans;
}
