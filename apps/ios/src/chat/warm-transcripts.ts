import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsChange, ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import type { KeptStorage } from "../store/kept.ts";
import { keptTranscript, writeKeptTranscript } from "./kept-transcript.ts";

/** How many of the newest chats keep a transcript ready before they're opened. */
export const WARM_CHATS = 8;

/** Reads one snapshot of a chat's turns, or undefined when it can't. */
export type ReadSnapshot = (chat: IdChat, signal: AbortSignal) => Promise<ChatsChange | undefined>;

/**
 * Keeps the newest chats' transcripts so they open at once, like the ones visited before. It reads
 * one chat at a time, skips any it already read at the row's `updated_at`, and starts over with
 * the newest list each time the list changes.
 */
export function createTranscriptWarmer({
  storage,
  read,
}: {
  storage: KeptStorage;
  read: ReadSnapshot;
}) {
  const warmed = new Map<IdChat, string>();
  let run: AbortController | undefined;

  const due = (rows: readonly ChatsRow[]): ChatsRow[] =>
    rows
      .filter((row) => row.archived !== true && row.side !== true)
      .slice(0, WARM_CHATS)
      .filter((row) => warmed.get(row.id) !== row.updated_at);

  return {
    warm(rows: readonly ChatsRow[]): Promise<void> {
      run?.abort();
      const current = new AbortController();
      run = current;
      const queue = due(rows);

      return (async () => {
        for (const row of queue) {
          if (current.signal.aborted) return;
          const snapshot = await read(row.id, current.signal).catch(() => undefined);
          if (current.signal.aborted) return;
          if (snapshot === undefined) continue;
          writeKeptTranscript(storage, row.id, keptTranscript({ snapshot, work: new Map() }));
          warmed.set(row.id, row.updated_at);
        }
      })();
    },
    stop() {
      run?.abort();
      run = undefined;
    },
  };
}

/** The first snapshot `turns.watch` sends for `chat`, then closes the watch. */
export function readFirstSnapshot(connection: Connection): ReadSnapshot {
  return async (chat, signal) => {
    for await (const change of connection.watch("turns.watch", { chat }, { signal })) {
      return change;
    }
    return undefined;
  };
}
