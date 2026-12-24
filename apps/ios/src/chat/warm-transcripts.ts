import type { ChatsChange, ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import type { KeptStorage } from "../store/kept.ts";
import {
  hasKeptTranscript,
  readTranscriptMarks,
  writeKeptTranscript,
  writeTranscriptMarks,
} from "./kept-transcript.ts";

export const WARM_CHATS = 30;

export type ReadSnapshot = (chat: IdChat, signal: AbortSignal) => Promise<ChatsChange | undefined>;

export function transcriptMark(row: ChatsRow): string {
  return `${row.sequence}@${row.updated_at}`;
}

export function warmableChats(rows: readonly ChatsRow[]): readonly ChatsRow[] {
  return rows
    .filter((row) => row.parent === undefined && row.archived !== true)
    .slice(0, WARM_CHATS);
}

export function createTranscriptWarmer({
  storage,
  read,
}: {
  storage: KeptStorage;
  read: ReadSnapshot;
}) {
  const warmed = new Map(readTranscriptMarks(storage));
  let run: AbortController | undefined;

  return {
    async warm(rows: readonly ChatsRow[]): Promise<void> {
      run?.abort();
      const reading = new AbortController();
      run = reading;

      for (const row of warmableChats(rows)) {
        const same = row.status === "running" || warmed.get(row.id) === transcriptMark(row);
        if (same && hasKeptTranscript(storage, row.id)) continue;
        const snapshot = await read(row.id, reading.signal).catch(() => undefined);
        if (reading.signal.aborted) return;
        if (snapshot === undefined) continue;
        if (!writeKeptTranscript(storage, row.id, snapshot)) continue;
        warmed.set(row.id, transcriptMark(row));
        writeTranscriptMarks(storage, warmed);
      }
    },
    stop() {
      run?.abort();
      run = undefined;
    },
  };
}
