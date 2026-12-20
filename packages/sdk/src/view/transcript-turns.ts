import type {
  CanvasDraftView,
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
import { turnGroups } from "./turn-groups.ts";
import type { TurnGroup } from "./turn-groups.ts";
import { partKey, runState, turnParts } from "./step-parts.ts";
import type { RunState, TurnPart } from "./step-parts.ts";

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
  /** The newest part's id, so the planning clock starts again when one lands. */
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
  /** Its steps and live items as parts, in order; see {@linkcode turnParts}. */
  readonly parts: readonly TurnPart[];
  /** Its parts gathered into the rows the transcript shows; see {@linkcode turnGroups}. */
  readonly groups: readonly TurnGroup[];
  /**
   * The turn's answer as the response group that follows `groups`, under the key its text
   * streamed with, so the row that showed the reply being written is the row that holds the
   * answer.
   */
  readonly reply: ResponseGroup | undefined;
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
  /** The canvases streaming in at calls that haven't finished, by call; the latest turn shows them. */
  readonly drafts?: ReadonlyMap<string, CanvasDraftView>;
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

type ResponseGroup = Extract<TurnGroup, { readonly kind: "response" }>;

/** A group's key, stable while the group grows and when its streamed text is saved. */
export function turnGroupKey(group: TurnGroup): string {
  if (group.kind === "part") return partKey(group.part);
  const [first] = group.parts;

  return `${group.kind}:${first === undefined ? "" : partKey(first)}`;
}

function runningTasks(parts: readonly TurnPart[]): ReadonlySet<string> {
  const tasks = new Set<string>();
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (
      part !== undefined &&
      part.kind === "tool" &&
      part.phase === "running" &&
      part.class.kind === "delegate" &&
      part.class.role === "task" &&
      part.class.child !== null
    ) {
      tasks.add(part.class.child);
    }
  }
  return tasks;
}

const EMPTY_STEPS: readonly ChatsStep[] = [];
const EMPTY_LIVE: readonly ChatsLiveItem[] = [];
const EMPTY_PARTS: readonly TurnPart[] = [];
const EMPTY_TASKS: ReadonlySet<string> = new Set();

const runsIndexCache = new WeakMap<readonly ChatsRunView[], ReadonlyMap<IdEntry, ChatsRunView>>();
const writtenSequenceCache = new WeakMap<readonly ChatsStep[], ReadonlyMap<string, number>>();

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

function indexWritten(steps: readonly ChatsStep[]): ReadonlyMap<string, number> {
  const cached = writtenSequenceCache.get(steps);
  if (cached !== undefined) return cached;
  const map = new Map<string, number>();
  for (const step of steps) {
    if (step.kind === "text") map.set(step.key, Number(step.sequence));
  }
  writtenSequenceCache.set(steps, map);
  return map;
}

interface TurnInputs {
  readonly turn: ChatsTurn;
  readonly run: ChatsRunView | undefined;
  readonly feedStatus: TurnSteps["status"] | undefined;
  readonly steps: readonly ChatsStep[] | undefined;
  readonly latest: boolean;
  readonly joins: boolean;
  readonly lastOfRun: boolean;
  readonly openedAt: number;
  readonly inOpenedWorked: boolean;
  readonly live: ChatsLive | undefined;
  readonly drafts: ReadonlyMap<string, CanvasDraftView> | undefined;
}

interface TurnRecord extends TurnInputs {
  readonly outOpenedWorked: boolean;
  readonly view: TurnView;
}

interface Transcript {
  readonly turns: readonly ChatsTurn[];
  readonly runs: readonly ChatsRunView[];
  readonly work: ReadonlyMap<IdEntry, TurnSteps>;
  readonly workSize: number;
  readonly live: ChatsLive | undefined;
  readonly drafts: ReadonlyMap<string, CanvasDraftView> | undefined;
  readonly canvases: ReadonlyMap<string, CanvasView> | undefined;
  readonly canvasesSize: number;
  readonly whole: ReadonlyMap<string, string> | undefined;
  readonly wholeSize: number;
  readonly records: readonly TurnRecord[];
  readonly views: readonly TurnView[];
}

const transcripts = new WeakMap<ChatsTurn, Transcript>();

function buildTurnView(
  inputs: TurnInputs,
  state: RunState,
  canvases: ReadonlyMap<string, CanvasView> | undefined,
  whole: ReadonlyMap<string, string> | undefined,
): TurnRecord {
  const {
    turn,
    run,
    feedStatus,
    steps,
    latest,
    lastOfRun,
    openedAt,
    inOpenedWorked,
    live,
    drafts,
  } = inputs;
  const working = latest && state === "running";
  const liveItems = live?.items ?? EMPTY_LIVE;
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
  const parts =
    steps !== undefined
      ? turnParts({
          steps: readySteps,
          live: !working
            ? EMPTY_LIVE
            : answer !== undefined && said === undefined
              ? liveItems.filter((item) => item.kind !== "text")
              : liveItems,
          answer: answer?.id,
          run: state,
          canvases,
          drafts: working ? drafts : undefined,
          turn: turn.id,
          whole,
        })
      : EMPTY_PARTS;
  const groups = turnGroups(parts);
  let reply: ResponseGroup | undefined;
  if (answer !== undefined) {
    const keys = steps === undefined ? undefined : partKeys(turn.id, readySteps);
    reply = {
      kind: "response",
      parts: [
        {
          id: answer.id,
          key:
            keys === undefined
              ? undefined
              : said === undefined
                ? keys.live("text", 0)
                : keys.saved.get(said.key),
          at: parseTimestampMs(answer.created_at),
          live: false,
          kind: "text",
          markdown: whole?.get(answer.id) ?? answer.text,
        },
      ],
    };
  }

  const hasWork = parts.length > 0 || (turn.work.calls ?? 0) > 0 || (turn.work.steps ?? 0) > 1;
  const outOpenedWorked = inOpenedWorked || hasWork;

  let workedMs: number | undefined;
  if (answer !== undefined && lastOfRun && state !== "running" && outOpenedWorked) {
    let maxAt = parseTimestampMs(said?.started_at ?? answer.created_at);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part === undefined) continue;
      const endAt = part.endedAt ?? part.at;
      if (endAt > maxAt) maxAt = endAt;
    }
    const diff = maxAt - openedAt;
    if (diff > 0) workedMs = diff;
  }

  const retry = working ? run?.retry : undefined;
  let busy = false;
  if (working) {
    for (let i = parts.length - 1; i >= 0; i--) {
      const part = parts[i];
      if (
        part !== undefined &&
        (part.kind === "tool" ? part.phase === "running" : part.kind !== "canvas" && part.live)
      ) {
        busy = true;
        break;
      }
    }
  }

  const replies: Reply[] = [];
  let written: ReadonlyMap<string, number> | undefined;
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    if (group === undefined || group.kind !== "response") continue;
    const row = turnGroupKey(group);
    for (let j = 0; j < group.parts.length; j++) {
      const text = group.parts[j];
      if (text === undefined) continue;
      if (text.live) {
        replies.push({ id: text.id, at: Number.NaN, row });
      } else {
        written ??= indexWritten(readySteps);
        replies.push({ id: text.id, at: written.get(text.id) ?? Number.NaN, row });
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
    joins: inputs.joins,
    latest,
    run,
    state,
    working,
    loaded: feedStatus === "ready" || feedStatus === "error",
    parts,
    groups,
    reply,
    workedMs,
    replies,
    retry,
    lastOfRun,
    live: {
      state: !working
        ? "idle"
        : groups.at(-1)?.kind === "step" && (retry === undefined || busy)
          ? "grouped"
          : "planning",
      planning: working && retry === undefined && !busy,
      newest: parts.at(-1)?.id,
      thought: undefined,
      waiting:
        working && run?.waiting !== undefined
          ? waitingLabel(
              run.waiting,
              run.waiting.on === "subagent" ? runningTasks(parts) : EMPTY_TASKS,
            )
          : undefined,
    },
  };

  return { ...inputs, outOpenedWorked, view };
}

/**
 * Each turn's parts, groups, replies and live row. Only the latest turn takes the live items, and
 * only while its run goes.
 *
 * The views are cached by the chat's first turn. A later call keeps the view of every turn whose
 * inputs are unchanged, so while a run streams only the latest turn is built again, and a page of
 * earlier turns loaded in front builds only that page. When nothing changed, it returns the same
 * array as before. A turn's inputs are the turn, its run and steps, the canvases and whole texts,
 * whether it is the latest, whether the turns beside it share its run, and, for the latest turn
 * while it works, the live items. Inputs are compared by identity, so pass new arrays and maps
 * instead of changing old ones in place.
 */
export function transcriptTurns({
  turns,
  runs,
  work,
  live,
  drafts,
  canvases,
  whole,
}: TranscriptInput): readonly TurnView[] {
  const canvasesSize = canvases?.size ?? 0;
  const wholeSize = whole?.size ?? 0;
  const count = turns.length;

  let offset = 0;
  let found: Transcript | undefined;
  for (const turn of turns) {
    found = transcripts.get(turn);
    if (found !== undefined) break;
    offset += 1;
  }
  const last =
    found !== undefined &&
    found.canvases === canvases &&
    found.canvasesSize === canvasesSize &&
    found.whole === whole &&
    found.wholeSize === wholeSize
      ? found
      : undefined;
  const sameRuns =
    last !== undefined &&
    (last.runs === runs ||
      (last.runs.length === runs.length && runs.every((run, i) => run === last.runs[i])));
  const shownRuns = sameRuns ? last.runs : runs;
  const sameWork = last !== undefined && last.work === work && last.workSize === work.size;

  let start = 0;
  if (sameRuns && offset === 0) {
    const limit = Math.min(count, last.turns.length);
    let same = sameWork && turns === last.turns ? limit : 0;
    while (same < limit) {
      const turn = turns[same];
      if (turn === undefined || turn !== last.turns[same]) break;
      if (!sameWork) {
        const feed = work.get(turn.id);
        const record = last.records[same];
        const steps = feed?.status === "ready" ? feed.data.steps : undefined;
        if (feed?.status !== record?.feedStatus || steps !== record?.steps) break;
      }
      same += 1;
    }
    start = same === count && count === last.turns.length ? count : Math.max(0, same - 1);
    if (start === count && (live !== last.live || drafts !== last.drafts)) start = count - 1;

    if (start === count) {
      const first = turns[0];
      if (first !== undefined && (!sameWork || turns !== last.turns)) {
        transcripts.set(first, { ...last, turns, work, workSize: work.size });
      }
      return last.views;
    }
  }

  const records = last === undefined || start === 0 ? [] : last.records.slice(0, start);
  const views = last === undefined || start === 0 ? [] : last.views.slice(0, start);
  const runsById = indexRuns(shownRuns);
  const before = records[start - 1];
  let openedAt = before?.openedAt ?? 0;
  let openedWorked = before?.outOpenedWorked ?? false;
  let rebuilt = false;

  for (let index = start; index < count; index++) {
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

    const prior = last?.records[index - offset];
    if (
      prior !== undefined &&
      prior.turn === turn &&
      prior.run === run &&
      prior.feedStatus === feedStatus &&
      prior.steps === steps &&
      prior.latest === latest &&
      prior.joins === joins &&
      prior.lastOfRun === lastOfRun &&
      (!joins || (prior.openedAt === openedAt && prior.inOpenedWorked === openedWorked)) &&
      (!working || (prior.live === live && prior.drafts === drafts))
    ) {
      openedAt = prior.openedAt;
      openedWorked = prior.outOpenedWorked;
      records.push(prior);
      views.push(prior.view);
      continue;
    }

    const record = buildTurnView(
      {
        turn,
        run,
        feedStatus,
        steps,
        latest,
        joins,
        lastOfRun,
        openedAt: joins ? openedAt : parseTimestampMs(turn.created_at),
        inOpenedWorked: joins && openedWorked,
        live: working ? live : undefined,
        drafts: working ? drafts : undefined,
      },
      state,
      canvases,
      whole,
    );
    openedAt = record.openedAt;
    openedWorked = record.outOpenedWorked;
    records.push(record);
    views.push(record.view);
    rebuilt = true;
  }

  const shown = !rebuilt && offset === 0 && last?.views.length === count ? last.views : views;

  const first = turns[0];
  if (first !== undefined) {
    const moved = found?.turns[0];
    if (moved !== undefined && moved !== first) transcripts.delete(moved);
    transcripts.set(first, {
      turns,
      runs: shownRuns,
      work,
      workSize: work.size,
      live,
      drafts,
      canvases,
      canvasesSize,
      whole,
      wholeSize,
      records,
      views: shown,
    });
  }

  return shown;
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
