import type { FeedState } from "@nyte-ai/sdk/react";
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

export function openChatLoading(feed: FeedState<ChatsChange>, row: ChatsRow | undefined): boolean {
  switch (feed.status) {
    case "idle":
    case "loading":
      return true;
    case "error":
      return false;
    case "ready":
      return row !== undefined && Number(row.sequence) > Number(feed.data.sequence);
  }
}

export interface TranscriptWarmer {
  readonly warm: (rows: readonly ChatsRow[]) => Promise<void>;
  readonly hold: () => () => void;
  readonly skip: (chat: IdChat) => () => void;
  readonly stop: () => void;
}

export function createTranscriptWarmer({
  storage,
  read,
}: {
  storage: KeptStorage;
  read: ReadSnapshot;
}): TranscriptWarmer {
  const warmed = new Map(readTranscriptMarks(storage));
  const open = new Map<IdChat, number>();
  let holds = 0;
  let asked: readonly ChatsRow[] | undefined;
  let run: AbortController | undefined;

  const halt = () => {
    run?.abort();
    run = undefined;
  };

  const warm = async (rows: readonly ChatsRow[]): Promise<void> => {
    halt();
    asked = rows;
    if (holds > 0) return;
    const reading = new AbortController();
    run = reading;

    for (const row of warmableChats(rows)) {
      if (open.has(row.id)) continue;
      const same = row.status === "running" || warmed.get(row.id) === transcriptMark(row);
      if (same && hasKeptTranscript(storage, row.id)) continue;
      const snapshot = await read(row.id, reading.signal).catch(() => undefined);
      if (reading.signal.aborted) return;
      if (snapshot === undefined) continue;
      if (!writeKeptTranscript(storage, row.id, snapshot)) continue;
      warmed.set(row.id, transcriptMark(row));
      writeTranscriptMarks(storage, warmed);
    }
  };

  return {
    warm,
    hold() {
      holds += 1;
      halt();

      return () => {
        holds -= 1;
        if (holds === 0 && asked !== undefined) void warm(asked);
      };
    },
    skip(chat) {
      open.set(chat, (open.get(chat) ?? 0) + 1);

      return () => {
        const left = (open.get(chat) ?? 1) - 1;
        if (left === 0) open.delete(chat);
        else open.set(chat, left);
      };
    },
    stop() {
      halt();
      asked = undefined;
    },
  };
}
