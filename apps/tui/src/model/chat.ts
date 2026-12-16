import type {
  ChatsChange,
  ChatsChatHeader,
  ChatsLive,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  ChatsTurns,
  ChatsWorkChange,
  IdEntry,
  IdRun,
  StoreItem,
} from "@nyte-ai/sdk/server";
import { runIsActive } from "@nyte-ai/sdk/view";
import { keepSame } from "../lib/same.ts";

export interface TurnWork {
  readonly steps: readonly ChatsStep[];
  readonly earlier: string | null;
  readonly live: ChatsLive | null;
}

export interface ChatView {
  readonly info: ChatsChatHeader;
  readonly head: IdEntry | null;
  readonly turns: readonly ChatsTurn[];
  readonly older: readonly ChatsTurn[];
  readonly runs: ReadonlyMap<IdRun, ChatsRunView>;
  readonly earlier: IdEntry | null;
  readonly start: IdEntry | null;
  readonly inbox: readonly StoreItem[];
  readonly waiting: number;
  readonly waitingIds: readonly IdEntry[];
  readonly live: ChatsLive | null;
  readonly work: ReadonlyMap<IdEntry, TurnWork>;
  readonly generation: number;
}

export function applyChatEvent(view: ChatView | null, event: ChatsChange): ChatView {
  const info = event.chat;

  if (info === undefined) throw new Error("Each chat snapshot must carry the chat.");

  const sent = keepSame(view?.turns ?? [], event.turns ?? [], (turn) => turn.id);
  const sentRuns = keepSame(view?.runs.values() ?? [], event.runs ?? [], (run) => run.id);
  const start = sent[0]?.id ?? null;
  const base = {
    info,
    head: event.head ?? null,
    start,
    inbox: event.inbox ?? [],
    waiting: event.waiting ?? 0,
    waitingIds: event.waiting_ids ?? [],
    live: liveFrom(event.live, view?.live ?? null),
  };

  if (view === null || view.start !== start) {
    return {
      ...base,
      turns: sent,
      older: [],
      runs: new Map(sentRuns.map((run) => [run.id, run])),
      earlier: event.earlier ?? null,
      work: new Map(),
      generation: (view?.generation ?? 0) + 1,
    };
  }

  const runs = new Map<IdRun, ChatsRunView>();

  for (const turn of view.older) {
    const run = view.runs.get(turn.run);

    if (run !== undefined) runs.set(run.id, run);
  }
  for (const run of sentRuns) runs.set(run.id, run);

  return {
    ...base,
    turns: [...view.older, ...sent],
    older: view.older,
    runs,
    earlier: view.older.length === 0 ? (event.earlier ?? null) : view.earlier,
    work: view.work,
    generation: view.generation,
  };
}

export function applyTurnsPage(view: ChatView, page: ChatsTurns): ChatView {
  const runs = new Map(view.runs);

  for (const run of page.runs) if (!runs.has(run.id)) runs.set(run.id, run);

  return {
    ...view,
    turns: [...page.turns, ...view.turns],
    older: [...page.turns, ...view.older],
    runs,
    earlier: page.earlier ?? null,
  };
}

export function applyWorkEvent(event: ChatsWorkChange, before: TurnWork | null = null): TurnWork {
  return {
    steps: keepSame(before?.steps ?? [], event.steps ?? [], (step) => step.key),
    earlier: event.earlier ?? null,
    live: liveFrom(event.live, before?.live ?? null),
  };
}

function liveFrom(next: ChatsLive | undefined, before: ChatsLive | null): ChatsLive | null {
  if (next === undefined) return null;

  const items = keepSame(
    before?.run === next.run ? before.items : [],
    next.items,
    (item) => item.id,
  );

  return before !== null &&
    before.run === next.run &&
    before.items.length === items.length &&
    before.items.every((item, index) => item === items[index])
    ? before
    : { run: next.run, items };
}

export function liveRun(view: ChatView | null): ChatsRunView | null {
  if (view === null) return null;
  let found: ChatsRunView | null = null;

  for (const run of view.runs.values()) {
    if (runIsActive(run) && (found === null || run.created_at > found.created_at)) found = run;
  }

  return found;
}

export function headRun(view: ChatView | null): ChatsRunView | null {
  const latest = view?.turns.at(-1);

  return latest === undefined ? null : (view?.runs.get(latest.run) ?? null);
}

export function userTurns(view: ChatView | null): readonly ChatsTurn[] {
  return (view?.turns ?? []).filter((turn) => turn.from === undefined);
}
