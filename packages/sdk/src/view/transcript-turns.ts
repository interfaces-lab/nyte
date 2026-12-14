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
import { parseTimestampMs } from "./format.ts";
import { partKeys } from "./part-keys.ts";
import type { Reply } from "./transcript-unread.ts";
import { displayTranscriptParts } from "./turn-parts.ts";
import type { TranscriptDisplayPart } from "./turn-parts.ts";
import { partKey, runState, stepMessages } from "./work-to-messages.ts";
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
  /**
   * The turn's answer as the response part that follows `parts`, under the key its text streamed
   * with, so the row that showed the reply being written is the row that holds the answer.
   */
  readonly reply: ResponsePart | undefined;
  /**
   * How long the turn worked before its reply began, from the message that opened its run. Only
   * the reply that ends a run that did work has it.
   */
  readonly workedMs: number | undefined;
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
  /** The texts read whole for steps the server sent cut short, by step key. */
  readonly whole?: ReadonlyMap<string, string>;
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

type ResponsePart = Extract<TranscriptDisplayPart, { readonly kind: "response" }>;

/** A display part's key, stable while the part grows and when its streamed text is saved. */
export function transcriptPartKey(part: TranscriptDisplayPart): string {
  if (part.kind === "part") return part.message.id;
  const [first] = part.messages;

  return `${part.kind}:${first === undefined ? "" : partKey(first)}`;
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
  whole,
}: TranscriptInput): readonly TurnView[] {
  const runsById = new Map(runs.map((run) => [run.id, run]));
  const liveItems = live?.items ?? [];
  let opened = { at: 0, worked: false };

  return turns.map((turn, index): TurnView => {
    const latest = index === turns.length - 1;
    const run = runsById.get(turn.run);
    const state = runState(run);
    const working = latest && state === "running";
    const feed = work.get(turn.id);
    const steps = feed?.status === "ready" ? feed.data.steps : [];
    const answer = turn.answer;
    const said = steps.find((step) => step.kind === "text" && step.entry === answer?.id);
    const messages =
      feed?.status === "ready"
        ? stepMessages({
            steps,
            live: !working
              ? []
              : answer !== undefined && said === undefined
                ? liveItems.filter((item) => item.kind !== "text")
                : liveItems,
            answer: answer?.id,
            run: state,
            canvases,
            turn: turn.id,
            whole,
          })
        : [];
    const parts = displayTranscriptParts(messages);
    const keys = partKeys(turn.id, steps);
    const reply: ResponsePart | undefined =
      answer === undefined
        ? undefined
        : {
            kind: "response",
            messages: [
              {
                kind: "part",
                id: answer.id,
                key:
                  feed?.status !== "ready"
                    ? undefined
                    : said === undefined
                      ? keys.live("text", 0)
                      : keys.saved.get(said.key),
                at: parseTimestampMs(answer.created_at),
                status: { kind: "settled", endedAt: undefined },
                partKind: "text",
                state: { markdown: whole?.get(answer.id) ?? answer.text },
              },
            ],
          };

    const joins = turns[index - 1]?.run === turn.run;
    const hasWork = messages.length > 0 || (turn.work.calls ?? 0) > 0 || (turn.work.steps ?? 0) > 1;
    opened = joins
      ? { at: opened.at, worked: opened.worked || hasWork }
      : { at: parseTimestampMs(turn.created_at), worked: hasWork };
    const lastOfRun = turns[index + 1]?.run !== turn.run;
    const replyAt =
      answer === undefined ? 0 : parseTimestampMs(said?.started_at ?? answer.created_at);
    const workedMs =
      answer !== undefined && lastOfRun && state !== "running" && opened.worked
        ? Math.max(
            replyAt,
            ...messages.map((message) =>
              message.status.kind === "settled"
                ? (message.status.endedAt ?? message.at)
                : message.at,
            ),
          ) - opened.at
        : undefined;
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
      joins,
      latest,
      run,
      state,
      working,
      loaded: feed?.status === "ready" || feed?.status === "error",
      messages,
      parts,
      reply,
      workedMs: workedMs !== undefined && workedMs > 0 ? workedMs : undefined,
      replies,
      retry,
      lastOfRun,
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
