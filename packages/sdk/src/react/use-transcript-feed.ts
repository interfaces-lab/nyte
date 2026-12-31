import type { Connection } from "../connect/index.ts";
import type {
  ChatsChange,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  ChatsWorkChange,
  IdChat,
  IdEntry,
} from "../server/client.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FeedState, WorkReadOptions } from "./use-feed.ts";

interface EarlierPages {
  readonly joinedTo: IdEntry;
  readonly turns: readonly ChatsTurn[];
  readonly runs: readonly ChatsRunView[];
  readonly earlier: IdEntry | undefined;
}

export interface TranscriptTurns {
  readonly turns: readonly ChatsTurn[];
  readonly runs: readonly ChatsRunView[];
  readonly loadEarlier: (() => Promise<number>) | undefined;
}

const EMPTY_TURNS: readonly ChatsTurn[] = [];
const EMPTY_RUNS: readonly ChatsRunView[] = [];
const EMPTY_OLDER: ReadonlyMap<string, FeedState<ChatsWorkChange>> = new Map();

function joinRuns(
  older: readonly ChatsRunView[],
  newer: readonly ChatsRunView[],
): readonly ChatsRunView[] {
  if (older.length === 0) return newer;
  if (newer.length === 0) return older;
  const ids = new Set(newer.map((run) => run.id));
  return [...older.filter((run) => !ids.has(run.id)), ...newer];
}

export function useTranscriptTurns(
  connection: Connection,
  chatId: IdChat,
  snapshot: ChatsChange | undefined,
  { brief = false }: WorkReadOptions = {},
): TranscriptTurns {
  const [pages, setPages] = useState<EarlierPages | undefined>();
  const snapshotTurns = snapshot?.turns ?? EMPTY_TURNS;
  const snapshotRuns = snapshot?.runs ?? EMPTY_RUNS;
  const snapshotEarlier = snapshot?.earlier;
  const first = snapshotTurns[0]?.id;
  const joined = first !== undefined && pages?.joinedTo === first ? pages : undefined;
  const cursor = joined === undefined ? snapshotEarlier : joined.earlier;

  const turns = useMemo(
    () => (joined === undefined ? snapshotTurns : [...joined.turns, ...snapshotTurns]),
    [joined, snapshotTurns],
  );
  const runs = useMemo(
    () => (joined === undefined ? snapshotRuns : joinRuns(joined.runs, snapshotRuns)),
    [joined, snapshotRuns],
  );

  const loadEarlier =
    cursor === undefined || first === undefined
      ? undefined
      : async (): Promise<number> => {
          const page = await connection.call(
            "turns.list",
            brief ? { chat: chatId, before: cursor, brief } : { chat: chatId, before: cursor },
          );
          setPages((current) => {
            const base = current?.joinedTo === first ? current : undefined;
            if ((base === undefined ? snapshotEarlier : base.earlier) !== cursor) return current;
            return {
              joinedTo: first,
              turns: [...page.turns, ...(base?.turns ?? EMPTY_TURNS)],
              runs: joinRuns(page.runs, base?.runs ?? EMPTY_RUNS),
              earlier: page.earlier,
            };
          });
          return page.turns.length;
        };

  return { turns, runs, loadEarlier };
}

const EARLIER_PAGES = 8;
const MAX_FOLDED_CHATS = 16;
const MAX_KEPT_PAGES = 32;

async function readPages(
  connection: Connection,
  chat: IdChat,
  turn: IdEntry,
  before: string,
  brief: boolean,
  signal: AbortSignal,
): Promise<ChatsWorkChange> {
  const form = brief ? { brief } : {};
  const latest = await connection.call("work.list", { chat, turn, before, ...form }, { signal });
  const pages = [latest.steps];
  let earlier = latest.earlier;

  while (pages.length < EARLIER_PAGES && earlier !== undefined && !signal.aborted) {
    const older = await connection
      .call("work.list", { chat, turn, before: earlier, ...form }, { signal })
      .catch(() => undefined);

    if (older === undefined) break;
    pages.unshift(older.steps);
    earlier = older.earlier;
  }

  return { ...latest, steps: pages.length === 1 ? latest.steps : pages.flat(), earlier };
}

interface Folded {
  readonly turn: IdEntry;
  readonly sent: ChatsStep[];
  readonly everyStepSent: ChatsStep[];
  readonly earlier: string | undefined;
}

const foldedByConnection = new WeakMap<Connection, Map<string, Folded>>();

function foldedKey(chatId: IdChat, brief: boolean): string {
  return `${chatId}\0${brief ? "b" : "f"}`;
}

function getFolded(connection: Connection, chatId: IdChat, brief: boolean): Folded | undefined {
  return foldedByConnection.get(connection)?.get(foldedKey(chatId, brief));
}

function setFolded(connection: Connection, chatId: IdChat, brief: boolean, value: Folded): void {
  let chats = foldedByConnection.get(connection);
  if (chats === undefined) {
    chats = new Map<string, Folded>();
    foldedByConnection.set(connection, chats);
  }
  const key = foldedKey(chatId, brief);
  if (!chats.has(key) && chats.size >= MAX_FOLDED_CHATS) {
    const first = chats.keys().next().value;
    if (first !== undefined) chats.delete(first);
  }
  chats.set(key, value);
}

function callsEnded(steps: readonly ChatsStep[]): boolean {
  return steps.every((step) => step.kind !== "tool" || step.outcome !== undefined);
}

function foldSteps(held: Folded | undefined, turn: ChatsTurn): Folded {
  const sent = turn.steps;
  const firstStep = sent[0];
  const first = firstStep === undefined ? undefined : firstStep.key;
  const at =
    held === undefined || turn.earlier_steps === undefined
      ? -1
      : held.everyStepSent.findIndex((step) => step.key === first);

  return at < 0 || held === undefined || !callsEnded(held.everyStepSent.slice(0, at))
    ? { turn: turn.id, sent, everyStepSent: sent, earlier: turn.earlier_steps }
    : {
        turn: turn.id,
        sent,
        everyStepSent: [...held.everyStepSent.slice(0, at), ...sent],
        earlier: held.earlier,
      };
}

function olderKey(turn: IdEntry, cursor: string, brief: boolean): string {
  return `${brief ? "brief" : "full"} ${turn} ${cursor}`;
}

const keptPages = new WeakMap<Connection, Map<string, FeedState<ChatsWorkChange>>>();

interface PagedFeed {
  readonly older: readonly (readonly ChatsStep[])[];
  readonly earlier: string | undefined;
  readonly state: FeedState<ChatsWorkChange>;
}

const pagedFeeds = new WeakMap<ChatsStep[], PagedFeed>();

function pagedFeed(
  steps: ChatsStep[],
  older: readonly (readonly ChatsStep[])[],
  earlier: string | undefined,
): FeedState<ChatsWorkChange> {
  const cached = pagedFeeds.get(steps);
  if (
    cached !== undefined &&
    cached.earlier === earlier &&
    cached.older.length === older.length &&
    cached.older.every((page, i) => page === older[i])
  ) {
    return cached.state;
  }
  const all = older.length === 0 ? steps : [...older.flat(), ...steps];
  const state: FeedState<ChatsWorkChange> = {
    status: "ready",
    data: earlier === undefined ? { steps: all } : { steps: all, earlier },
  };
  pagedFeeds.set(steps, { older, earlier, state });
  return state;
}

interface OlderPage {
  readonly turn: IdEntry;
  readonly cursor: string;
}

interface ScopedOlder {
  readonly connection: Connection;
  readonly chatId: IdChat;
  readonly entries: ReadonlyMap<string, FeedState<ChatsWorkChange>>;
}

export interface TurnSteps {
  readonly work: ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>>;
  readonly loadEarlier: (turn: IdEntry) => Promise<void>;
}

export function useTurnSteps(
  connection: Connection,
  chatId: IdChat,
  turns: readonly ChatsTurn[],
  { brief = false }: WorkReadOptions = {},
): TurnSteps {
  const latest = turns.at(-1);
  const [olderState, setOlderState] = useState<ScopedOlder>(() => ({
    connection,
    chatId,
    entries: EMPTY_OLDER,
  }));
  const requested = useRef(new Set<string>());
  const running = useRef(new Map<string, OlderPage>());
  const seen = useRef(latest);
  const abortRef = useRef<AbortController | undefined>(undefined);

  const older =
    olderState.connection === connection && olderState.chatId === chatId
      ? olderState.entries
      : EMPTY_OLDER;

  const stored = getFolded(connection, chatId, brief);
  const held = stored !== undefined && stored.turn === latest?.id ? stored : undefined;
  const active =
    latest === undefined
      ? undefined
      : held !== undefined && held.sent === latest.steps
        ? held
        : foldSteps(held, latest);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Commits the folded step window for the latest turn after render.
  useEffect(() => {
    if (active !== undefined) setFolded(connection, chatId, brief, active);
  }, [connection, chatId, brief, active]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Scopes in-flight page fetches to the active chat and clears failed pages on reconnect.
  useEffect(() => {
    const controller = new AbortController();
    const activeRequests = requested.current;
    const runningPages = running.current;
    abortRef.current = controller;
    activeRequests.clear();
    runningPages.clear();

    let wasOpen = connection.state.get().kind === "open";
    const unsub = connection.state.subscribe(() => {
      const isOpen = connection.state.get().kind === "open";
      const reconnected = isOpen && !wasOpen;
      wasOpen = isOpen;
      if (!reconnected) return;
      setOlderState((current) => {
        if (current.connection !== connection || current.chatId !== chatId) return current;
        const cleaned = new Map<string, FeedState<ChatsWorkChange>>();
        for (const [key, value] of current.entries) {
          if (value.status === "error") activeRequests.delete(key);
          else cleaned.set(key, value);
        }
        if (cleaned.size === current.entries.size) return current;
        return { connection, chatId, entries: cleaned };
      });
    });

    return () => {
      controller.abort();
      if (abortRef.current === controller) abortRef.current = undefined;
      unsub();
      activeRequests.clear();
    };
  }, [connection, chatId]);

  const { work, pending, pendingKey } = useMemo(() => {
    const nextWork = new Map<IdEntry, FeedState<ChatsWorkChange>>();
    const nextPending: OlderPage[] = [];

    for (let i = 0; i < turns.length; i++) {
      const turn = turns[i];
      if (turn === undefined) continue;
      const isFolded = active !== undefined && turn.id === active.turn;
      const baseSteps = isFolded ? active.everyStepSent : turn.steps;
      let earlier = isFolded ? active.earlier : turn.earlier_steps;
      const pages: (readonly ChatsStep[])[] = [];
      while (earlier !== undefined) {
        const key = olderKey(turn.id, earlier, brief);
        const page = older.get(key) ?? keptPages.get(connection)?.get(key);

        if (page === undefined) {
          if (pages.length === 0) nextPending.push({ turn: turn.id, cursor: earlier });
          break;
        }
        if (page.status !== "ready") break;
        pages.unshift(page.data.steps);
        earlier = page.data.earlier;
      }

      nextWork.set(turn.id, pagedFeed(baseSteps, pages, earlier));
    }

    const key = nextPending.map(({ turn, cursor }) => olderKey(turn, cursor, brief)).join("\n");
    return { work: nextWork, pending: nextPending, pendingKey: key };
  }, [connection, turns, older, brief, active]);

  const read = (turn: IdEntry, cursor: string): Promise<void> => {
    const key = olderKey(turn, cursor, brief);
    const controller = abortRef.current ?? new AbortController();
    const signal = controller.signal;
    const asked = seen.current;

    const readAgainLater = (): void => {
      if (turn === seen.current?.id) running.current.set(key, { turn, cursor });
    };
    const settle = (state: FeedState<ChatsWorkChange>): void => {
      if (signal.aborted) return;
      setOlderState((current) => {
        const base =
          current.connection === connection && current.chatId === chatId
            ? current.entries
            : EMPTY_OLDER;
        if (state.status === "error" && base.get(key)?.status === "ready") return current;
        return { connection, chatId, entries: new Map(base).set(key, state) };
      });
    };

    requested.current.add(key);
    return readPages(connection, chatId, turn, cursor, brief, signal).then(
      (data) => {
        const page: FeedState<ChatsWorkChange> = { status: "ready", data };
        const ended = callsEnded(data.steps);
        if (ended && !signal.aborted) {
          const kept = keptPages.get(connection) ?? new Map<string, FeedState<ChatsWorkChange>>();
          keptPages.set(connection, kept.set(key, page));
          const [oldest = key] = kept.keys();
          if (kept.size > MAX_KEPT_PAGES) kept.delete(oldest);
        }
        settle(page);
        if (ended || signal.aborted) return;
        if (seen.current !== asked) return read(turn, cursor);
        readAgainLater();
      },
      (cause: unknown) => {
        requested.current.delete(key);
        if (signal.aborted) return;
        readAgainLater();
        settle({
          status: "error",
          message: cause instanceof Error ? cause.message : String(cause),
        });
      },
    );
  };

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Reads the pages before a turn's first page once it shows with older steps left.
  useEffect(() => {
    for (let i = 0; i < pending.length; i++) {
      const item = pending[i];
      if (item !== undefined && !requested.current.has(olderKey(item.turn, item.cursor, brief))) {
        void read(item.turn, item.cursor);
      }
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- pendingKey names every pending read.
  }, [connection, chatId, brief, pendingKey]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Reads a page again while one of its calls runs, since the turn's own steps no longer say how that call ended.
  useEffect(() => {
    seen.current = latest;
    const pages = [...running.current.values()];
    running.current.clear();
    for (const page of pages) void read(page.turn, page.cursor);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- each change of the latest turn asks once.
  }, [latest]);

  const loadEarlier = async (turn: IdEntry): Promise<void> => {
    const shown = work.get(turn);
    const cursor = shown !== undefined && shown.status === "ready" ? shown.data.earlier : undefined;

    if (cursor !== undefined) await read(turn, cursor);
  };

  return { work, loadEarlier };
}
