import type {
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
  StoreOption,
  StoreQuestion,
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
  readonly questions: readonly StoreQuestion[];
  readonly asking: number;
  readonly live: Live | null;
  /** The work read for each turn, while the work is open. */
  readonly work: ReadonlyMap<IdEntry, TurnWork>;
  /** Counts snapshots. A page or work read for an older one no longer fits and is dropped. */
  readonly generation: number;
}

type Standing = Pick<
  ChatView,
  "head" | "inbox" | "waiting" | "waitingIds" | "questions" | "asking"
>;

/**
 * Applies one `turns.watch` event: a snapshot replaces everything; an event a write caused replaces
 * the chat, head, inbox and questions, and merges the turns and runs it names; any event's live
 * replaces or extends the live work, and its absence means none is left.
 */
export function applyChatEvent(view: ChatView | null, event: ChatsChange): ChatView {
  const kept = event.snapshot === true ? null : view;
  const info = event.chat ?? view?.info;

  if (info === undefined) throw new Error("The first chat event must carry the chat.");

  const standing: Standing =
    event.chat === undefined && view !== null
      ? view
      : {
          head: event.head ?? null,
          inbox: event.inbox ?? [],
          waiting: event.waiting ?? 0,
          waitingIds: event.waiting_ids ?? [],
          questions: event.questions ?? [],
          asking: event.asking ?? 0,
        };

  return {
    ...standing,
    info,
    turns: mergeTurns(kept?.turns ?? [], event.turns ?? []),
    runs: mergeRuns(kept?.runs ?? new Map(), event.runs ?? []),
    earlier: event.earlier ?? kept?.earlier ?? null,
    live: liveAfter(kept?.live ?? null, event.live),
    work: kept?.work ?? new Map(),
    generation: kept === null ? (view?.generation ?? 0) + 1 : kept.generation,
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

/** Applies one `work.list` result or `work.watch` event to what is held of a turn's work. */
export function applyWorkEvent(work: TurnWork | undefined, event: ChatsWorkChange): TurnWork {
  const kept = event.snapshot === true ? undefined : work;
  const steps = [...(kept?.steps ?? [])];

  for (const step of event.steps ?? []) {
    const at = steps.findIndex((held) => held.key === step.key);

    if (at < 0) steps.push(step);
    else steps[at] = step;
  }

  return {
    steps,
    earlier: event.earlier ?? kept?.earlier ?? null,
    live: liveAfter(kept?.live ?? null, event.live),
  };
}

function mergeTurns(held: readonly ChatsTurn[], sent: readonly ChatsTurn[]): readonly ChatsTurn[] {
  const turns = [...held];

  for (const turn of sent) {
    const at = turns.findIndex((candidate) => candidate.id === turn.id);
    const known = turns[at];

    if (known === undefined) turns.push(turn);
    else turns[at] = { ...pickMessage(known), ...turn };
  }

  return turns;
}

function pickMessage(turn: ChatsTurn): Pick<ChatsTurn, "text" | "from" | "clipped"> {
  return {
    ...(turn.text === undefined ? {} : { text: turn.text }),
    ...(turn.from === undefined ? {} : { from: turn.from }),
    ...(turn.clipped === undefined ? {} : { clipped: turn.clipped }),
  };
}

function mergeRuns(
  held: ReadonlyMap<IdRun, ChatsRunView>,
  sent: readonly ChatsRunView[],
): ReadonlyMap<IdRun, ChatsRunView> {
  if (sent.length === 0) return held;
  const runs = new Map(held);

  for (const run of sent) runs.set(run.id, run);

  return runs;
}

function sameItem(a: { readonly id: string; readonly kind: ChatsLiveKind }, b: typeof a): boolean {
  return a.id === b.id && (a.kind === "tool") === (b.kind === "tool");
}

function liveAfter(held: Live | null, next: ChatsLive | undefined): Live | null {
  if (next === undefined) return null;
  const before = held?.run === next.run ? held.items : [];

  const grown = next.items.map((item): LiveItem => {
    const known = before.find((candidate) => sameItem(candidate, item));

    return {
      id: item.id,
      kind: item.kind,
      text: item.fresh === true || known === undefined ? item.text : known.text + item.text,
    };
  });

  if (next.whole === true) return { run: next.run, items: grown };
  const kept = before.map((item) => grown.find((candidate) => sameItem(candidate, item)) ?? item);
  const added = grown.filter((item) => !before.some((candidate) => sameItem(candidate, item)));

  return { run: next.run, items: [...kept, ...added] };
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

/** The options a question offers, or null when it wants free text. The server sends an empty list for that. */
export function choices(question: StoreQuestion | null | undefined): readonly StoreOption[] | null {
  const options = question?.options ?? [];

  return options.length === 0 ? null : options;
}
