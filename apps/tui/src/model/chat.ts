import type {
  ChatsChange,
  ChatsChatHeader,
  ChatsLive,
  ChatsRunView,
  ChatsTurn,
  ChatsTurns,
  IdEntry,
  IdRun,
  StoreItem,
} from "@nyte-ai/sdk/server";
import { runIsActive } from "@nyte-ai/sdk/view";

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
  /** What the chat's run is streaming now. Null when nothing streams. */
  readonly live: ChatsLive | null;
  readonly generation: number;
}

/**
 * Applies a chat snapshot from `turns.watch`. Earlier turns read with `turns.list` are kept while
 * the snapshot starts at the same turn. When it starts elsewhere, the view starts over with a new
 * generation, so replies to reads made for the old view are dropped.
 *
 * @throws When the snapshot doesn't carry the chat's header.
 */
export function applyChatEvent(view: ChatView | null, event: ChatsChange): ChatView {
  const info = event.chat;

  if (info === undefined) throw new Error("Each chat snapshot must carry the chat.");

  const sent = event.turns ?? [];
  const sentRuns = event.runs ?? [];
  const start = sent[0]?.id ?? null;
  const base = {
    info,
    head: event.head ?? null,
    start,
    inbox: event.inbox ?? [],
    waiting: event.waiting ?? 0,
    waitingIds: event.waiting_ids ?? [],
    live: event.live ?? null,
  };

  if (view === null || view.start !== start) {
    return {
      ...base,
      turns: sent,
      older: [],
      runs: new Map(sentRuns.map((run) => [run.id, run])),
      earlier: event.earlier ?? null,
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
  return (view?.turns ?? []).filter((turn) => turn.from === undefined && turn.job === undefined);
}
