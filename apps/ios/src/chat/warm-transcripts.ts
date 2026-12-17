import type { ChatsChange, ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import type { KeptStorage } from "../store/kept.ts";
import { writeKeptTranscript } from "./kept-transcript.ts";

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

  return {
    async warm(rows: readonly ChatsRow[]): Promise<void> {
      run?.abort();
      const current = new AbortController();
      run = current;
      const queue = rows
        .filter((row) => row.archived !== true && row.side !== true)
        .slice(0, WARM_CHATS)
        .filter((row) => warmed.get(row.id) !== row.updated_at);

      for (const row of queue) {
        const snapshot = await read(row.id, current.signal).catch(() => undefined);
        if (current.signal.aborted) return;
        if (snapshot === undefined) continue;
        writeKeptTranscript(storage, row.id, snapshot);
        warmed.set(row.id, row.updated_at);
      }
    },
    stop() {
      run?.abort();
      run = undefined;
    },
  };
}
