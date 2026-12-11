import type {
  ActivityAction,
  ActivityRecord,
  ChatsChange,
  ChatsChatHeader,
  ChatsEntry,
  ChatsLive,
  ChatsLiveKind,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  ChatsTurns,
  ChatsWorkChange,
  IdEntry,
  IdRun,
  StoreItem,
} from "@nyte-ai/sdk/server";

export interface LiveItem {
  readonly id: string;
  readonly kind: ChatsLiveKind;
  readonly text: string;
}

/** A run's unsaved work. In `turns.watch` only text items carry their text. */
export interface Live {
  readonly run: IdRun;
  readonly items: readonly LiveItem[];
}

/** One turn's work as `work.list` and `work.watch` have brought it. */
export interface TurnWork {
  readonly steps: readonly ChatsStep[];
  /** The key of the first step held, when older steps are left. */
  readonly earlier: string | null;
  readonly live: Live | null;
}

/** One chat as `turns.watch` has brought it so far, with the pages read before it. */
export interface ChatView {
  readonly info: ChatsChatHeader;
  readonly head: IdEntry | null;
  /** The turns on the chat's path that are held, oldest first. */
  readonly turns: readonly ChatsTurn[];
  readonly runs: ReadonlyMap<IdRun, ChatsRunView>;
  /** The oldest turn held, when older ones are left for `turns.list`. */
  readonly earlier: IdEntry | null;
  readonly inbox: readonly StoreItem[];
  readonly waiting: number;
  readonly waitingIds: readonly IdEntry[];
  readonly live: Live | null;
  /** The work read for each turn, while the work is open. */
  readonly work: ReadonlyMap<IdEntry, TurnWork>;
  /** Counts branch resets. A page or work read for an older one no longer fits and is dropped. */
  readonly generation: number;
}

/**
 * Applies one `turns.watch` snapshot. When the snapshot continues the branch held, paged older
 * turns and read turn work stay; when the branch changes, everything resets and starts a new
 * generation so stale page or work reads are dropped.
 */
export function applyChatEvent(view: ChatView | null, event: ChatsChange): ChatView {
  const info = event.chat;

  if (info === undefined) throw new Error("Each chat snapshot must carry the chat.");

  const sent = event.turns ?? [];
  const sentRuns = event.runs ?? [];
  const base = {
    info,
    head: event.head ?? null,
    inbox: event.inbox ?? [],
    waiting: event.waiting ?? 0,
    waitingIds: event.waiting_ids ?? [],
    live: liveFrom(event.live),
  };
  const anchor = view === null ? null : continuationPrefix(view.turns, sent, event.earlier);

  if (view === null || anchor === null) {
    return {
      ...base,
      turns: sent,
      runs: new Map(sentRuns.map((run) => [run.id, run])),
      earlier: event.earlier ?? null,
      work: new Map(),
      generation: (view?.generation ?? 0) + 1,
    };
  }

  const prefix = anchor === 0 ? [] : view.turns.slice(0, anchor);

  return {
    ...base,
    turns: prefix.length === 0 ? sent : [...prefix, ...sent],
    runs: runsFor(prefix, view.runs, sentRuns),
    earlier: anchor === 0 ? (event.earlier ?? null) : view.earlier,
    work: view.work,
    generation: view.generation,
  };
}

/** Puts a page of older turns before the ones held. Runs held stay, since the watch keeps them current. */
export function applyTurnsPage(view: ChatView, page: ChatsTurns): ChatView {
  const held = new Set(view.turns.map((turn) => turn.id));
  const runs = new Map(view.runs);

  for (const run of page.runs) if (!runs.has(run.id)) runs.set(run.id, run);

  return {
    ...view,
    turns: [...page.turns.filter((turn) => !held.has(turn.id)), ...view.turns],
    runs,
    earlier: page.earlier ?? null,
  };
}

/** Turns one `work.list` result or `work.watch` snapshot into what is held of a turn's work. */
export function applyWorkEvent(event: ChatsWorkChange): TurnWork {
  return {
    steps: event.steps ?? [],
    earlier: event.earlier ?? null,
    live: liveFrom(event.live),
  };
}

function continuationPrefix(
  held: readonly ChatsTurn[],
  sent: readonly ChatsTurn[],
  earlier: IdEntry | undefined,
): number | null {
  if (held.length === 0) return 0;

  const first = sent[0];

  if (first === undefined) return null;

  const anchor = held.findIndex((turn) => turn.id === first.id);

  if (anchor < 0 || (anchor > 0 && earlier === undefined)) return null;

  const overlap = held.length - anchor;

  if (overlap > sent.length) return null;

  for (let index = 0; index < overlap; index += 1) {
    if (held[anchor + index]?.id !== sent[index]?.id) return null;
  }

  return anchor;
}

function runsFor(
  prefix: readonly ChatsTurn[],
  held: ReadonlyMap<IdRun, ChatsRunView>,
  sent: readonly ChatsRunView[],
): ReadonlyMap<IdRun, ChatsRunView> {
  const runs = new Map<IdRun, ChatsRunView>();

  for (const turn of prefix) {
    const run = held.get(turn.run);

    if (run !== undefined) runs.set(run.id, run);
  }

  for (const run of sent) runs.set(run.id, run);

  return runs;
}

function liveFrom(next: ChatsLive | undefined): Live | null {
  if (next === undefined) return null;

  return {
    run: next.run,
    items: next.items.map((item): LiveItem => ({ id: item.id, kind: item.kind, text: item.text })),
  };
}

const GOING: ReadonlySet<string | undefined> = new Set(["queued", "running", "stopping"]);

export function going(run: ChatsRunView | null | undefined): boolean {
  return GOING.has(run?.status);
}

/** The run that is queued, going or stopping, if there is one. */
export function liveRun(view: ChatView | null): ChatsRunView | null {
  if (view === null) return null;
  let found: ChatsRunView | null = null;

  for (const run of view.runs.values()) {
    if (going(run) && (found === null || run.created_at > found.created_at)) found = run;
  }

  return found;
}

/** The run of the latest turn: the one whose end the transcript shows last. */
export function headRun(view: ChatView | null): ChatsRunView | null {
  const latest = view?.turns.at(-1);

  return latest === undefined ? null : (view?.runs.get(latest.run) ?? null);
}

export function entryText(entry: ChatsEntry): string {
  return entry.message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n");
}

/** The owner's own messages among the turns held, the ones an edit can rewrite. */
export function userTurns(view: ChatView | null): readonly ChatsTurn[] {
  return (view?.turns ?? []).filter((turn) => turn.from === undefined);
}

/** The options a question offers, or null when it wants free text: a record without actions takes text. */
export function choices(
  question: ActivityRecord | null | undefined,
): readonly ActivityAction[] | null {
  const options = question?.actions ?? [];

  return options.length === 0 ? null : options;
}
