import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { FeedState } from "@nyte-ai/sdk/react";
import type { ChatsChange, ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { useHost, useHostLive } from "../computers/host-context.tsx";
import { debounced } from "../store/kept.ts";
import type { KeptStorage } from "../store/kept.ts";
import { useSaveWhenQuiet } from "../store/quiet.ts";
import { readKeptTranscript, sameSettledSnapshot, writeKeptTranscript } from "./kept-transcript.ts";
import { WARM_CHATS, createTranscriptWarmer } from "./warm-transcripts.ts";

const KEEP_WAIT_MS = 1500;

const KEEP_MAX_WAIT_MS = 5000;

/**
 * The transcript kept for `chat` on its last visit, and keeps what the server shows for the next
 * one: once its settled part has been quiet a moment, at most every few seconds while turns settle,
 * and whenever the screen goes away or the app leaves the foreground. The live stream alone never
 * schedules a write, since it isn't kept. Nothing is kept until the server's snapshot arrives.
 */
export function useKeptTranscript(
  chat: IdChat,
  feed: FeedState<ChatsChange>,
): ChatsChange | undefined {
  const { store } = useHost();
  const storage = store.kept;
  const [kept] = useState(() => readKeptTranscript(storage, chat));
  const [keeper] = useState(() => debounced({ wait: KEEP_WAIT_MS, maxWait: KEEP_MAX_WAIT_MS }));
  const snapshot = feed.status === "ready" ? feed.data : undefined;
  const lastScheduled = useRef<
    | { readonly storage: KeptStorage; readonly chat: IdChat; readonly snapshot: ChatsChange }
    | undefined
  >(undefined);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps each snapshot the server sends whose settled part changed, since the live stream isn't kept; the debounce decides when it is written
  useEffect(() => {
    if (snapshot === undefined) return;
    const previous = lastScheduled.current;
    if (
      previous !== undefined &&
      previous.storage === storage &&
      previous.chat === chat &&
      sameSettledSnapshot(previous.snapshot, snapshot)
    ) {
      return;
    }
    lastScheduled.current = { storage, chat, snapshot };
    keeper.schedule(() => writeKeptTranscript(storage, chat, snapshot));
  }, [chat, keeper, snapshot, storage]);

  useSaveWhenQuiet(() => keeper.flush());

  return kept;
}

async function readFirstSnapshot(
  connection: Connection,
  chat: IdChat,
  signal: AbortSignal,
): Promise<ChatsChange | undefined> {
  for await (const change of connection.watch("turns.watch", { chat, brief: true }, { signal })) {
    return change;
  }
  return undefined;
}

/** Keeps the newest of `rows` ready to open while the host answers. */
export function useWarmTranscripts(rows: readonly ChatsRow[]): void {
  const { connection, store } = useHost();
  const live = useHostLive();
  const [warmer] = useState(() =>
    createTranscriptWarmer({
      storage: store.kept,
      read: (chat, signal) => readFirstSnapshot(connection, chat, signal),
    }),
  );
  const key = rows
    .slice(0, WARM_CHATS)
    .map((row) => `${row.id}@${row.updated_at}`)
    .join(",");
  const start = useEffectEvent(() => warmer.warm(rows));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads the newest chats' transcripts off screen while the host answers, and stops when it doesn't
  useEffect(() => {
    if (!live || key === "") return;
    void start();

    return () => warmer.stop();
  }, [warmer, live, key]);
}
