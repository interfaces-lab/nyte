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
import { useEffect, useRef, useState } from "react";
import type { FeedState, WorkReadOptions } from "./use-feed.ts";

interface EarlierPages {
  readonly joinedTo: IdEntry;
  readonly turns: readonly ChatsTurn[];
  readonly runs: readonly ChatsRunView[];
  readonly earlier: IdEntry | undefined;
}

/** A chat's turns with the earlier pages read; see {@linkcode useTranscriptTurns}. */
export interface TranscriptTurns {
  readonly turns: readonly ChatsTurn[];
  readonly runs: readonly ChatsRunView[];
  /** Reads the page of turns before the oldest shown; undefined when none are older. */
  readonly loadEarlier: (() => Promise<number>) | undefined;
}

function joinRuns(
  older: readonly ChatsRunView[],
  newer: readonly ChatsRunView[],
): readonly ChatsRunView[] {
  const ids = new Set(newer.map((run) => run.id));
  return [...older.filter((run) => !ids.has(run.id)), ...newer];
}

/**
 * The watched window of turns with the pages read before it through `turns.list`. The pages stay
 * only while the window still starts at the turn they were joined to.
 */
export function useTranscriptTurns(
  connection: Connection,
  chatId: IdChat,
  snapshot: ChatsChange | undefined,
  { brief = false }: WorkReadOptions = {},
): TranscriptTurns {
  const [pages, setPages] = useState<EarlierPages | undefined>();
  const first = snapshot?.turns[0]?.id;
  const joined = pages !== undefined && pages.joinedTo === first ? pages : undefined;
  const cursor = joined === undefined ? snapshot?.earlier : joined.earlier;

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
            if ((base === undefined ? snapshot?.earlier : base.earlier) !== cursor) return current;
            return {
              joinedTo: first,
              turns: [...page.turns, ...(base?.turns ?? [])],
              runs: joinRuns(page.runs, base?.runs ?? []),
              earlier: page.earlier,
            };
          });
          return page.turns.length;
        };

  return {
    turns: [...(joined?.turns ?? []), ...(snapshot?.turns ?? [])],
    runs: joinRuns(joined?.runs ?? [], snapshot?.runs ?? []),
    loadEarlier,
  };
}

const EARLIER_PAGES = 8;

async function readPages(
  connection: Connection,
  chat: IdChat,
  turn: IdEntry,
  before: string,
  brief: boolean,
): Promise<ChatsWorkChange> {
  const form = brief ? { brief } : {};
  const latest = await connection.call("work.list", { chat, turn, before, ...form });
  const pages = [latest.steps];
  let earlier = latest.earlier;

  while (pages.length < EARLIER_PAGES && earlier !== undefined) {
    const older = await connection
      .call("work.list", { chat, turn, before: earlier, ...form })
      .catch(() => undefined);

    if (older === undefined) break;
    pages.unshift(older.steps);
    earlier = older.earlier;
  }

  return { ...latest, steps: pages.flat(), earlier };
}

interface Folded {
  readonly turn: IdEntry;
  readonly brief: boolean;
  readonly sent: readonly ChatsStep[];
  readonly everyStepSent: readonly ChatsStep[];
  readonly earlier: string | undefined;
}

function foldSteps(held: Folded | undefined, turn: ChatsTurn, brief: boolean): Folded {
  const sent = turn.steps;
  const first = sent[0]?.key;
  const at =
    held === undefined || turn.earlier_steps === undefined
      ? -1
      : held.everyStepSent.findIndex((step) => step.key === first);

  return at < 0 || held === undefined
    ? { turn: turn.id, brief, sent, everyStepSent: sent, earlier: turn.earlier_steps }
    : {
        turn: turn.id,
        brief,
        sent,
        everyStepSent: [...held.everyStepSent.slice(0, at), ...sent],
        earlier: held.earlier,
      };
}

function olderKey(turn: IdEntry, cursor: string, brief: boolean): string {
  return `${brief ? "brief" : "full"} ${turn} ${cursor}`;
}

/** Each turn's steps, and the way to read more of a turn; see {@linkcode useTurnSteps}. */
export interface TurnSteps {
  readonly work: ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>>;
  /** Reads the next pages of steps before the ones held for a turn that has `earlier`. */
  readonly loadEarlier: (turn: IdEntry) => Promise<void>;
}

export function useTurnSteps(
  connection: Connection,
  chatId: IdChat,
  turns: readonly ChatsTurn[],
  { brief = false }: WorkReadOptions = {},
): TurnSteps {
  const latest = turns.at(-1);
  const [folded, setFolded] = useState<Folded | undefined>();
  const [older, setOlder] = useState<ReadonlyMap<string, FeedState<ChatsWorkChange>>>(
    () => new Map(),
  );
  const requested = useRef(new Set<string>());

  const held = folded?.turn === latest?.id && folded?.brief === brief ? folded : undefined;
  if (latest !== undefined && held?.sent !== latest.steps) {
    setFolded(foldSteps(held, latest, brief));
  }

  const own = (turn: ChatsTurn): { steps: readonly ChatsStep[]; earlier: string | undefined } =>
    turn.id === held?.turn
      ? { steps: held.everyStepSent, earlier: held.earlier }
      : { steps: turn.steps, earlier: turn.earlier_steps };

  const work = new Map<IdEntry, FeedState<ChatsWorkChange>>();
  const pending: { readonly turn: IdEntry; readonly cursor: string }[] = [];

  for (const turn of turns) {
    const base = own(turn);
    const pages = [base.steps];
    let earlier = base.earlier;

    while (earlier !== undefined) {
      const page = older.get(olderKey(turn.id, earlier, brief));

      if (page === undefined) {
        if (pages.length === 1) pending.push({ turn: turn.id, cursor: earlier });
        break;
      }
      if (page.status !== "ready") break;
      pages.unshift(page.data.steps);
      earlier = page.data.earlier;
    }

    work.set(turn.id, {
      status: "ready",
      data: { steps: pages.flat(), ...(earlier === undefined ? {} : { earlier }) },
    });
  }

  const pendingKey = pending.map(({ turn, cursor }) => olderKey(turn, cursor, brief)).join("\n");

  const read = (turn: IdEntry, cursor: string): Promise<void> => {
    const key = olderKey(turn, cursor, brief);

    requested.current.add(key);
    return readPages(connection, chatId, turn, cursor, brief).then(
      (data) => {
        setOlder((current) => new Map(current).set(key, { status: "ready", data }));
      },
      (cause: unknown) => {
        requested.current.delete(key);
        const message = cause instanceof Error ? cause.message : String(cause);
        setOlder((current) => new Map(current).set(key, { status: "error", message }));
      },
    );
  };

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Reads the pages before a turn's first page once it shows with older steps left.
  useEffect(() => {
    for (const { turn, cursor } of pending) {
      if (!requested.current.has(olderKey(turn, cursor, brief))) void read(turn, cursor);
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- pendingKey names every pending read.
  }, [connection, chatId, brief, pendingKey]);

  const loadEarlier = async (turn: IdEntry): Promise<void> => {
    const shown = work.get(turn);
    const cursor = shown?.status === "ready" ? shown.data.earlier : undefined;

    if (cursor !== undefined) await read(turn, cursor);
  };

  return { work, loadEarlier };
}

/** Each turn's steps alone, as {@linkcode useTurnSteps} reads them. */
export function useTurnWork(
  connection: Connection,
  chatId: IdChat,
  turns: readonly ChatsTurn[],
  options: WorkReadOptions = {},
): ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>> {
  return useTurnSteps(connection, chatId, turns, options).work;
}
