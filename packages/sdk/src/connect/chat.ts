import type {
  ChatsChange,
  ChatsChatHeader,
  ChatsListChange,
  ChatsLive,
  ChatsLiveKind,
  ChatsRow,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  ChatsTurns,
  ChatsWorkChange,
  IdChat,
  IdEntry,
  IdRun,
  StoreItem,
  StoreQuestion,
} from "../server/client.ts";
import { ServerError } from "../server/client.ts";
import type { Connection } from "./connection.ts";
import { whileWatched } from "./live.ts";
import type { Live } from "./live.ts";
import { markLanded } from "./outbox.ts";
import type { Unsent } from "./outbox.ts";

export interface LiveItem {
  readonly id: string;
  readonly kind: ChatsLiveKind;
  readonly text: string;
}

export interface LiveWork {
  readonly run: IdRun;
  readonly items: readonly LiveItem[];
}

export interface ChatView {
  readonly info: ChatsChatHeader;
  readonly head: IdEntry | null;
  readonly turns: readonly ChatsTurn[];
  readonly runs: ReadonlyMap<IdRun, ChatsRunView>;
  readonly earlier: IdEntry | null;
  readonly inbox: readonly StoreItem[];
  readonly waiting: number;
  readonly waitingIds: readonly IdEntry[];
  readonly questions: readonly StoreQuestion[];
  readonly asking: number;
  readonly live: LiveWork | null;
  readonly generation: number;
}

export interface TurnWork {
  readonly steps: readonly ChatsStep[];
  readonly earlier: string | null;
  readonly live: LiveWork | null;
}

type Standing = Pick<
  ChatView,
  "head" | "inbox" | "waiting" | "waitingIds" | "questions" | "asking"
>;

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
    generation: kept === null ? (view?.generation ?? 0) + 1 : kept.generation,
  };
}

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

export function applyWorkEvent(work: TurnWork | null, event: ChatsWorkChange): TurnWork {
  const kept = event.snapshot === true ? null : work;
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

export function applyChatsEvent(
  rows: readonly ChatsRow[],
  event: ChatsListChange,
): readonly ChatsRow[] {
  const kept = event.snapshot === true ? [] : rows;
  const fresh = new Set(event.chats.map((row) => row.id));

  return [...event.chats, ...kept.filter((row) => !fresh.has(row.id))].toSorted(newestFirst);
}

function newestFirst(a: ChatsRow, b: ChatsRow): number {
  const longer = b.sequence.length - a.sequence.length;

  if (longer !== 0) return longer;

  return a.sequence < b.sequence ? 1 : a.sequence > b.sequence ? -1 : 0;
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

function liveAfter(held: LiveWork | null, next: ChatsLive | undefined): LiveWork | null {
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

export interface Watched<T> {
  readonly value: T;
  readonly error: ServerError | null;
}

export interface ChatState {
  readonly view: ChatView | null;
  readonly unsent: readonly Unsent[];
  readonly error: ServerError | null;
}

export interface ChatList {
  readonly rows: readonly ChatsRow[];
  readonly more: boolean;
}

function failure(cause: unknown): ServerError {
  return cause instanceof ServerError ? cause : new ServerError("internal", String(cause));
}

function follow<T>(
  initial: T,
  run: (signal: AbortSignal, apply: (change: (held: T) => T) => void) => Promise<void>,
): Live<Watched<T>> {
  let held: Watched<T> = { value: initial, error: null };

  return whileWatched<Watched<T>>(held, (set) => {
    const stop = new AbortController();
    const apply = (change: (value: T) => T): void => {
      held = { value: change(held.value), error: null };
      set(held);
    };

    run(stop.signal, apply).catch((cause: unknown) => {
      if (stop.signal.aborted) return;
      held = { value: held.value, error: failure(cause) };
      set(held);
    });

    return () => stop.abort();
  });
}

function moved(live: Live<unknown>, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      leave();
      signal.removeEventListener("abort", done);
      resolve();
    };
    const leave = live.subscribe(done);

    signal.addEventListener("abort", done);
  });
}

function landed(view: ChatView): ReadonlySet<string> {
  return new Set<string>([...view.turns.map((turn) => turn.id), ...view.waitingIds]);
}

export function watchChat(connection: Connection, chat: IdChat): Live<ChatState> {
  const view = follow<ChatView | null>(null, async (signal, apply) => {
    for (;;) {
      const outboxBefore = connection.outbox.get();

      try {
        for await (const event of connection.watch("turns.watch", { chat }, { signal })) {
          let next: ChatView | null = null;

          apply((held) => (next = applyChatEvent(held, event)));

          if (next !== null) markLanded(connection.outbox, landed(next));
        }

        return;
      } catch (cause) {
        if (!(cause instanceof ServerError && cause.code === "not_found")) throw cause;
        if (!connection.outbox.get().some((one) => one.chat === chat && one.state === "sending")) {
          throw cause;
        }

        if (connection.outbox.get() === outboxBefore) await moved(connection.outbox, signal);
      }
    }
  });

  const read = (): ChatState => {
    const watched = view.get();

    return {
      view: watched.value,
      unsent: connection.outbox.get().filter((one) => one.chat === chat),
      error: watched.error,
    };
  };

  return whileWatched(read(), (set) => {
    const update = (): void => set(read());
    const leaveView = view.subscribe(update);
    const leaveOutbox = connection.outbox.subscribe(update);

    update();

    return () => {
      leaveView();
      leaveOutbox();
    };
  });
}

export function watchChats(connection: Connection): Live<Watched<ChatList>> {
  return follow<ChatList>({ rows: [], more: false }, async (signal, apply) => {
    for await (const event of connection.watch("chats.watch", {}, { signal })) {
      apply((held) => ({
        rows: applyChatsEvent(held.rows, event),
        more: event.snapshot === true ? event.more === true : (event.more ?? held.more),
      }));
    }
  });
}

export function watchWork(
  connection: Connection,
  chat: IdChat,
  turn: IdEntry,
): Live<Watched<TurnWork | null>> {
  return follow<TurnWork | null>(null, async (signal, apply) => {
    for await (const event of connection.watch("work.watch", { chat, turn }, { signal })) {
      apply((held) => applyWorkEvent(held, event));
    }
  });
}
