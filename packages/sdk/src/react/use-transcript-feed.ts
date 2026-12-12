import type { Connection } from "../connect/index.ts";
import type {
  ChatsChange,
  ChatsRunView,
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

/**
 * Each turn's steps: the latest turn through `work.watch`, since only it grows, and every other
 * turn once through `work.list`, since a turn that is no longer the latest doesn't change.
 */
export function useTurnWork(
  connection: Connection,
  chatId: IdChat,
  turnIds: readonly IdEntry[],
): ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>> {
  const latest = turnIds.at(-1);
  const watched = useWorkFeed(connection, chatId, latest);
  const [listed, setListed] = useState<ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>>>(
    () => new Map(),
  );
  const [lastWatched, setLastWatched] = useState<
    { readonly turn: IdEntry; readonly data: ChatsWorkChange } | undefined
  >();
  const requested = useRef(new Set<IdEntry>());

  if (
    latest !== undefined &&
    watched.status === "ready" &&
    (lastWatched?.turn !== latest || lastWatched.data !== watched.data)
  ) {
    setLastWatched({ turn: latest, data: watched.data });
  }

  const settled = turnIds.slice(0, -1);
  const settledKey = settled.join(" ");

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Reads each settled turn's steps once when the turn first shows.
  useEffect(() => {
    for (const turn of settledKey === "" ? [] : settledKey.split(" ")) {
      if (requested.current.has(turn)) continue;
      requested.current.add(turn);
      void connection.call("work.list", { chat: chatId, turn }).then(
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

  const work = new Map<IdEntry, FeedState<ChatsWorkChange>>();
  for (const turn of turnIds) {
    const seen: FeedState<ChatsWorkChange> | undefined =
      lastWatched?.turn === turn ? { status: "ready", data: lastWatched.data } : undefined;
    if (turn === latest) {
      work.set(turn, watched.status === "loading" ? (seen ?? LOADING) : watched);
    } else {
      const read = listed.get(turn);
      work.set(
        turn,
        read?.status === "ready" || read?.status === "error" ? read : (seen ?? LOADING),
      );
    }
  }
  return work;
}
