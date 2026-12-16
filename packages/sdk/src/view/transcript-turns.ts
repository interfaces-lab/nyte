import type {
  CanvasView,
  ChatsLive,
  ChatsLiveItem,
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

function runningTasks(messages: readonly Message[]): ReadonlySet<string> {
  const tasks = new Set<string>();
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    if (
      message !== undefined &&
      message.partKind === "tool" &&
      message.state.phase === "running" &&
      message.state.class.kind === "delegate" &&
      message.state.class.role === "task" &&
      message.state.class.child !== null
    ) {
      tasks.add(message.state.class.child);
    }
  }
  return tasks;
}

const EMPTY_STEPS: readonly ChatsStep[] = [];
const EMPTY_LIVE: readonly ChatsLiveItem[] = [];
const EMPTY_MESSAGES: readonly Message[] = [];
const EMPTY_WRITTEN: ReadonlyMap<string, number> = new Map();
const EMPTY_TASKS: ReadonlySet<string> = new Set();

interface CachedWrittenPrefix {
  readonly steps: readonly ChatsStep[];
  readonly map: ReadonlyMap<string, number>;
}

const runsIndexCache = new WeakMap<readonly ChatsRunView[], ReadonlyMap<IdEntry, ChatsRunView>>();
const writtenSequenceCache = new WeakMap<readonly ChatsStep[], ReadonlyMap<string, number>>();
const writtenPrefixCache = new WeakMap<ChatsStep, CachedWrittenPrefix>();

function indexRuns(runs: readonly ChatsRunView[]): ReadonlyMap<IdEntry, ChatsRunView> {
  const cached = runsIndexCache.get(runs);
  if (cached !== undefined) return cached;
  const map = new Map<IdEntry, ChatsRunView>();
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    if (run !== undefined) map.set(run.id, run);
  }
  runsIndexCache.set(runs, map);
  return map;
}

function sameWrittenStep(a: ChatsStep | undefined, b: ChatsStep | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  if (a.kind !== "text" && b.kind !== "text") return true;
  return a.kind === "text" && b.kind === "text" && a.key === b.key && a.sequence === b.sequence;
}

function indexWritten(steps: readonly ChatsStep[]): ReadonlyMap<string, number> {
  const length = steps.length;
  if (length === 0) return EMPTY_WRITTEN;
  const cached = writtenSequenceCache.get(steps);
  if (cached !== undefined) return cached;

  const first = steps[0];
  const prev = first === undefined ? undefined : writtenPrefixCache.get(first);
  if (prev !== undefined && length >= prev.steps.length) {
    const prevSteps = prev.steps;
    const prevLength = prevSteps.length;
    let allMatch = true;
    for (let i = 0; i < prevLength; i++) {
      if (!sameWrittenStep(steps[i], prevSteps[i])) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      let extended: Map<string, number> | undefined;
      for (let i = prevLength; i < length; i++) {
        const step = steps[i];
        if (step !== undefined && step.kind === "text") {
          extended ??= new Map(prev.map);
          extended.set(step.key, Number(step.sequence));
        }
      }
      const result = extended ?? prev.map;
      writtenSequenceCache.set(steps, result);
      if (first !== undefined) writtenPrefixCache.set(first, { steps, map: result });
      return result;
    }
  }

  let map: Map<string, number> | undefined;
  for (let i = 0; i < length; i++) {
    const step = steps[i];
    if (step !== undefined && step.kind === "text") {
      map ??= new Map();
      map.set(step.key, Number(step.sequence));
    }
  }
  const result = map ?? EMPTY_WRITTEN;
  writtenSequenceCache.set(steps, result);
  if (first !== undefined) writtenPrefixCache.set(first, { steps, map: result });
  return result;
}

interface CachedTurn {
  readonly run: ChatsRunView | undefined;
  readonly feedStatus: TurnSteps["status"] | undefined;
  readonly steps: readonly ChatsStep[] | undefined;
  readonly canvases: ReadonlyMap<string, CanvasView> | undefined;
  readonly canvasesSize: number;
  readonly whole: ReadonlyMap<string, string> | undefined;
  readonly wholeSize: number;
  readonly latest: boolean;
  readonly joins: boolean;
  readonly lastOfRun: boolean;
  readonly inOpenedAt: number;
  readonly inOpenedWorked: boolean;
  readonly live: ChatsLive | undefined;
  readonly outOpenedAt: number;
  readonly outOpenedWorked: boolean;
  readonly view: TurnView;
}

interface CachedTranscriptResult {
  readonly runs: readonly ChatsRunView[];
  readonly work: ReadonlyMap<IdEntry, TurnSteps>;
  readonly workSize: number;
  readonly canvases: ReadonlyMap<string, CanvasView> | undefined;
  readonly canvasesSize: number;
  readonly whole: ReadonlyMap<string, string> | undefined;
  readonly wholeSize: number;
  readonly live: ChatsLive | undefined;
  readonly lastWorking: boolean;
  readonly lastFeed: TurnSteps | undefined;
  readonly lastInOpenedAt: number;
  readonly lastInOpenedWorked: boolean;
  readonly views: readonly TurnView[];
}

const turnViewCache = new WeakMap<ChatsTurn, CachedTurn>();
const transcriptResultCache = new WeakMap<readonly ChatsTurn[], CachedTranscriptResult>();

interface BuildTurnParams {
  readonly turn: ChatsTurn;
  readonly run: ChatsRunView | undefined;
  readonly state: RunState;
  readonly working: boolean;
  readonly feed: TurnSteps | undefined;
  readonly feedStatus: TurnSteps["status"] | undefined;
  readonly steps: readonly ChatsStep[] | undefined;
  readonly latest: boolean;
  readonly joins: boolean;
  readonly lastOfRun: boolean;
  readonly inOpenedAt: number;
  readonly inOpenedWorked: boolean;
  readonly live: ChatsLive | undefined;
  readonly liveItems: readonly ChatsLiveItem[];
  readonly canvases: ReadonlyMap<string, CanvasView> | undefined;
  readonly canvasesSize: number;
  readonly whole: ReadonlyMap<string, string> | undefined;
  readonly wholeSize: number;
}

function buildTurnView({
  turn,
  run,
  state,
  working,
  feed,
  feedStatus,
  steps,
  latest,
  joins,
  lastOfRun,
  inOpenedAt,
  inOpenedWorked,
  live,
  liveItems,
  canvases,
  canvasesSize,
  whole,
  wholeSize,
}: BuildTurnParams): {
  readonly view: TurnView;
  readonly outOpenedAt: number;
  readonly outOpenedWorked: boolean;
} {
  const readySteps = steps ?? EMPTY_STEPS;
  const answer = turn.answer;
  let said: ChatsStep | undefined;
  if (answer !== undefined) {
    for (let i = 0; i < readySteps.length; i++) {
      const step = readySteps[i];
      if (step !== undefined && step.kind === "text" && step.entry === answer.id) {
        said = step;
        break;
      }
    }
  }
  const messages =
    feed?.status === "ready"
      ? stepMessages({
          steps: readySteps,
          live: !working
            ? EMPTY_LIVE
            : answer !== undefined && said === undefined
              ? liveItems.filter((item) => item.kind !== "text")
              : liveItems,
          answer: answer?.id,
          run: state,
          canvases,
          turn: turn.id,
          whole,
        })
      : EMPTY_MESSAGES;
  const parts = displayTranscriptParts(messages);
  let reply: ResponsePart | undefined;
  if (answer !== undefined) {
    const keys = feed?.status === "ready" ? partKeys(turn.id, readySteps) : undefined;
    reply = {
      kind: "response",
      messages: [
        {
          kind: "part",
          id: answer.id,
          key:
            keys === undefined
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
  }

  const hasWork = messages.length > 0 || (turn.work.calls ?? 0) > 0 || (turn.work.steps ?? 0) > 1;
  const outOpenedAt: number = inOpenedAt;
  const outOpenedWorked: boolean = inOpenedWorked || hasWork;

  let workedMs: number | undefined;
  if (answer !== undefined && lastOfRun && state !== "running" && outOpenedWorked) {
    let maxAt = parseTimestampMs(said?.started_at ?? answer.created_at);
    for (let i = 0; i < messages.length; i++) {
      const message = messages[i];
      if (message === undefined) continue;
      const endAt =
        message.status.kind === "settled" ? (message.status.endedAt ?? message.at) : message.at;
      if (endAt > maxAt) maxAt = endAt;
    }
    const diff = maxAt - outOpenedAt;
    if (diff > 0) workedMs = diff;
  }

  const retry = working ? run?.retry : undefined;
  let busy = false;
  if (working) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      if (
        message !== undefined &&
        (message.partKind === "tool"
          ? message.state.phase === "running" && message.status.kind === "live"
          : message.status.kind === "live")
      ) {
        busy = true;
        break;
      }
    }
  }

  const replies: Reply[] = [];
  let written: ReadonlyMap<string, number> | undefined;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part === undefined || part.kind !== "response") continue;
    const row = transcriptPartKey(part);
    for (let j = 0; j < part.messages.length; j++) {
      const message = part.messages[j];
      if (message === undefined) continue;
      if (message.status.kind === "live") {
        replies.push({ id: message.id, at: Number.NaN, row });
      } else {
        written ??= indexWritten(readySteps);
        replies.push({
          id: message.id,
          at: written.get(message.id) ?? Number.NaN,
          row,
        });
      }
    }
  }
  if (answer !== undefined) {
    replies.push({
      id: answer.id,
      at: Number(answer.sequence),
      row: `answer:${answer.id}`,
    });
  }

  const view: TurnView = {
    turn,
    source: messageSource(turn),
    joins,
    latest,
    run,
    state,
    working,
    loaded: feedStatus === "ready" || feedStatus === "error",
    messages,
    parts,
    reply,
    workedMs,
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
      waiting:
        working && run?.waiting !== undefined
          ? waitingLabel(
              run.waiting,
              run.waiting.on === "subagent" ? runningTasks(messages) : EMPTY_TASKS,
            )
          : undefined,
    },
  };

  turnViewCache.set(turn, {
    run,
    feedStatus,
    steps,
    canvases,
    canvasesSize,
    whole,
    wholeSize,
    latest,
    joins,
    lastOfRun,
    inOpenedAt,
    inOpenedWorked,
    live: working ? live : undefined,
    outOpenedAt,
    outOpenedWorked,
    view,
  });

  return { view, outOpenedAt, outOpenedWorked };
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
  const canvasesSize = canvases?.size ?? 0;
  const wholeSize = whole?.size ?? 0;
  const workSize = work.size;
  const count = turns.length;
  const liveItems = live?.items ?? EMPTY_LIVE;

  const cachedResult = transcriptResultCache.get(turns);
  if (
    cachedResult !== undefined &&
    cachedResult.runs === runs &&
    cachedResult.work === work &&
    cachedResult.workSize === workSize &&
    cachedResult.canvases === canvases &&
    cachedResult.canvasesSize === canvasesSize &&
    cachedResult.whole === whole &&
    cachedResult.wholeSize === wholeSize
  ) {
    if (count === 0) return cachedResult.views;
    const lastTurn = turns[count - 1];
    if (lastTurn !== undefined && work.get(lastTurn.id) === cachedResult.lastFeed) {
      if (cachedResult.live === live || !cachedResult.lastWorking) return cachedResult.views;

      const runsById = indexRuns(runs);
      const run = runsById.get(lastTurn.run);
      const state = runState(run);
      const feed = cachedResult.lastFeed;
      const feedStatus = feed?.status;
      const steps = feed?.status === "ready" ? feed.data.steps : undefined;
      const joins = count > 1 && turns[count - 2]?.run === lastTurn.run;
      const built = buildTurnView({
        turn: lastTurn,
        run,
        state,
        working: state === "running",
        feed,
        feedStatus,
        steps,
        latest: true,
        joins,
        lastOfRun: true,
        inOpenedAt: cachedResult.lastInOpenedAt,
        inOpenedWorked: cachedResult.lastInOpenedWorked,
        live,
        liveItems,
        canvases,
        canvasesSize,
        whole,
        wholeSize,
      });
      const views = cachedResult.views.slice();
      views[count - 1] = built.view;
      transcriptResultCache.set(turns, {
        runs,
        work,
        workSize,
        canvases,
        canvasesSize,
        whole,
        wholeSize,
        live,
        lastWorking: built.view.working,
        lastFeed: feed,
        lastInOpenedAt: cachedResult.lastInOpenedAt,
        lastInOpenedWorked: cachedResult.lastInOpenedWorked,
        views,
      });
      return views;
    }
  }

  const runsById = indexRuns(runs);
  const views: TurnView[] = [];
  let openedAt = 0;
  let openedWorked = false;
  let lastWorking = false;
  let lastFeed: TurnSteps | undefined;
  let lastInOpenedAt = 0;
  let lastInOpenedWorked = false;

  for (let index = 0; index < count; index++) {
    const turn = turns[index];
    if (turn === undefined) continue;
    const latest = index === count - 1;
    const run = runsById.get(turn.run);
    const state = runState(run);
    const working = latest && state === "running";
    const feed = work.get(turn.id);
    const feedStatus = feed?.status;
    const steps = feed?.status === "ready" ? feed.data.steps : undefined;
    const joins = index > 0 && turns[index - 1]?.run === turn.run;
    const lastOfRun = index === count - 1 || turns[index + 1]?.run !== turn.run;

    const cached = turnViewCache.get(turn);
    if (
      cached !== undefined &&
      cached.run === run &&
      cached.feedStatus === feedStatus &&
      cached.steps === steps &&
      cached.canvases === canvases &&
      cached.canvasesSize === canvasesSize &&
      cached.whole === whole &&
      cached.wholeSize === wholeSize &&
      cached.latest === latest &&
      cached.joins === joins &&
      cached.lastOfRun === lastOfRun &&
      (!joins || (cached.inOpenedAt === openedAt && cached.inOpenedWorked === openedWorked)) &&
      (!working || cached.live === live)
    ) {
      if (latest) {
        lastWorking = working;
        lastFeed = feed;
        lastInOpenedAt = cached.inOpenedAt;
        lastInOpenedWorked = cached.inOpenedWorked;
      }
      openedAt = cached.outOpenedAt;
      openedWorked = cached.outOpenedWorked;
      views.push(cached.view);
      continue;
    }

    const inOpenedAt: number = joins ? openedAt : parseTimestampMs(turn.created_at);
    const inOpenedWorked: boolean = joins ? openedWorked : false;

    const built = buildTurnView({
      turn,
      run,
      state,
      working,
      feed,
      feedStatus,
      steps,
      latest,
      joins,
      lastOfRun,
      inOpenedAt,
      inOpenedWorked,
      live,
      liveItems,
      canvases,
      canvasesSize,
      whole,
      wholeSize,
    });
    if (latest) {
      lastWorking = working;
      lastFeed = feed;
      lastInOpenedAt = inOpenedAt;
      lastInOpenedWorked = inOpenedWorked;
    }
    openedAt = built.outOpenedAt;
    openedWorked = built.outOpenedWorked;
    views.push(built.view);
  }

  transcriptResultCache.set(turns, {
    runs,
    work,
    workSize,
    canvases,
    canvasesSize,
    whole,
    wholeSize,
    live,
    lastWorking,
    lastFeed,
    lastInOpenedAt,
    lastInOpenedWorked,
    views,
  });

  return views;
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
