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
import { useWorkFeed } from "./use-feed.ts";
import type { FeedState } from "./use-feed.ts";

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
): TranscriptTurns {
  const [pages, setPages] = useState<EarlierPages | undefined>();
  const first = snapshot?.turns[0]?.id;
  const joined = pages !== undefined && pages.joinedTo === first ? pages : undefined;
  const cursor = joined === undefined ? snapshot?.earlier : joined.earlier;

  const loadEarlier =
    cursor === undefined || first === undefined
      ? undefined
      : async (): Promise<number> => {
          const page = await connection.call("turns.list", { chat: chatId, before: cursor });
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

const LOADING: FeedState<never> = { status: "loading" };

const EARLIER_PAGES = 8;

async function readPages(
  connection: Connection,
  chat: IdChat,
  turn: IdEntry,
  before: string | undefined,
): Promise<ChatsWorkChange> {
  const latest = await connection.call(
    "work.list",
    before === undefined ? { chat, turn } : { chat, turn, before },
  );
  const pages = [latest.steps];
  let earlier = latest.earlier;

  while (pages.length < EARLIER_PAGES && earlier !== undefined) {
    const older = await connection
      .call("work.list", { chat, turn, before: earlier })
      .catch(() => undefined);

    if (older === undefined) break;
    pages.unshift(older.steps);
    earlier = older.earlier;
  }

  return { ...latest, steps: pages.flat(), earlier };
}

interface Watched {
  readonly turn: IdEntry;
  readonly data: ChatsWorkChange;
  readonly everyStepSent: readonly ChatsStep[];
  readonly olderCursor: string | undefined;
}

function watchedSteps(held: Watched | undefined, turn: IdEntry, data: ChatsWorkChange): Watched {
  const first = data.steps[0]?.key;
  const at =
    held === undefined || data.earlier === undefined
      ? -1
      : held.everyStepSent.findIndex((step) => step.key === first);

  return at < 0 || held === undefined
    ? { turn, data, everyStepSent: data.steps, olderCursor: data.earlier }
    : {
        turn,
        data,
        everyStepSent: [...held.everyStepSent.slice(0, at), ...data.steps],
        olderCursor: held.olderCursor,
      };
}

interface Before {
  readonly turn: IdEntry;
  readonly cursor: string;
  readonly steps: readonly ChatsStep[];
  readonly earlier: string | undefined;
}

/** Each turn's steps, and the way to read more of a turn; see {@linkcode useTurnSteps}. */
export interface TurnSteps {
  /**
   * Each turn's steps. A turn is loading until all of its steps are read, or eight pages of them;
   * `earlier` on a ready turn says older steps are still left.
   */
  readonly work: ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>>;
  /** Reads the next pages of steps before the ones held for a turn that has `earlier`. */
  readonly loadEarlier: (turn: IdEntry) => Promise<void>;
}

/**
 * Each turn's steps: the latest turn through `work.watch`, since only it grows, and every other
 * turn once through `work.list`, since a turn that is no longer the latest doesn't change. A turn
 * with more steps than one page holds is read back through its `earlier` cursor before it shows,
 * and the latest turn keeps the steps its watch has moved past.
 */
export function useTurnSteps(
  connection: Connection,
  chatId: IdChat,
  turnIds: readonly IdEntry[],
): TurnSteps {
  const latest = turnIds.at(-1);
  const watched = useWorkFeed(connection, chatId, latest);
  const [listed, setListed] = useState<ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>>>(
    () => new Map(),
  );
  const [lastWatched, setLastWatched] = useState<Watched | undefined>();
  const [before, setBefore] = useState<Before | undefined>();
  const requested = useRef(new Set<IdEntry>());

  if (
    latest !== undefined &&
    watched.status === "ready" &&
    (lastWatched?.turn !== latest || lastWatched.data !== watched.data)
  ) {
    setLastWatched(
      watchedSteps(lastWatched?.turn === latest ? lastWatched : undefined, latest, watched.data),
    );
  }

  const settled = turnIds.slice(0, -1);
  const settledKey = settled.join(" ");

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Reads each settled turn's steps once when the turn first shows.
  useEffect(() => {
    for (const turn of settledKey === "" ? [] : settledKey.split(" ")) {
      if (requested.current.has(turn)) continue;
      requested.current.add(turn);
      void readPages(connection, chatId, turn, undefined).then(
        (data) => {
          setListed((current) => new Map(current).set(turn, { status: "ready", data }));
        },
        (cause: unknown) => {
          requested.current.delete(turn);
          const message = cause instanceof Error ? cause.message : String(cause);
          setListed((current) => new Map(current).set(turn, { status: "error", message }));
        },
      );
    }
  }, [connection, chatId, settledKey]);

  const olderCursor = lastWatched?.olderCursor;
  const olderOf = olderCursor === undefined ? undefined : lastWatched?.turn;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Reads the steps before the ones the latest turn's watch began at.
  useEffect(() => {
    if (olderOf === undefined || olderCursor === undefined) return undefined;
    let current = true;

    void readPages(connection, chatId, olderOf, olderCursor).then(
      (read) => {
        if (current) {
          setBefore({
            turn: olderOf,
            cursor: olderCursor,
            steps: read.steps,
            earlier: read.earlier,
          });
        }
      },
      () => {
        if (current) {
          setBefore({ turn: olderOf, cursor: olderCursor, steps: [], earlier: olderCursor });
        }
      },
    );

    return () => {
      current = false;
    };
  }, [connection, chatId, olderOf, olderCursor]);

  const joined =
    before !== undefined &&
    before.turn === lastWatched?.turn &&
    before.cursor === lastWatched.olderCursor
      ? before
      : undefined;
  const seen: FeedState<ChatsWorkChange> | undefined =
    lastWatched === undefined || (lastWatched.olderCursor !== undefined && joined === undefined)
      ? undefined
      : {
          status: "ready",
          data: {
            ...lastWatched.data,
            steps: [...(joined?.steps ?? []), ...lastWatched.everyStepSent],
            earlier: joined?.earlier,
          },
        };

  const work = new Map<IdEntry, FeedState<ChatsWorkChange>>();
  for (const turn of turnIds) {
    const held = lastWatched?.turn === turn ? (seen ?? LOADING) : undefined;
    if (turn === latest) {
      work.set(turn, watched.status === "error" ? watched : (held ?? LOADING));
    } else {
      const read = listed.get(turn);
      work.set(
        turn,
        read?.status === "ready" || read?.status === "error" ? read : (held ?? LOADING),
      );
    }
  }

  const loadEarlier = async (turn: IdEntry): Promise<void> => {
    const held = work.get(turn);
    const cursor = held?.status === "ready" ? held.data.earlier : undefined;

    if (cursor === undefined) return;
    const read = await readPages(connection, chatId, turn, cursor);

    if (turn === joined?.turn) {
      setBefore((current) =>
        current === joined
          ? { ...joined, steps: [...read.steps, ...joined.steps], earlier: read.earlier }
          : current,
      );
    } else {
      setListed((current) => {
        const now = current.get(turn);

        return now?.status !== "ready" || now.data.earlier !== cursor
          ? current
          : new Map(current).set(turn, {
              status: "ready",
              data: {
                ...now.data,
                steps: [...read.steps, ...now.data.steps],
                earlier: read.earlier,
              },
            });
      });
    }
  };

  return { work, loadEarlier };
}

/** Each turn's steps alone, as {@linkcode useTurnSteps} reads them. */
export function useTurnWork(
  connection: Connection,
  chatId: IdChat,
  turnIds: readonly IdEntry[],
): ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>> {
  return useTurnSteps(connection, chatId, turnIds).work;
}
