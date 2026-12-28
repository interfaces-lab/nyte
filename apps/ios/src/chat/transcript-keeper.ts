import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import type { FeedState } from "@nyte-ai/sdk/react";
import { first } from "@nyte-ai/sdk/server";
import type { ChatsChange, ChatsListChange, ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { useHost, useHostLive } from "../computers/host-context.tsx";
import { debounced } from "../store/kept.ts";
import type { KeptStorage } from "../store/kept.ts";
import { useSaveWhenQuiet } from "../store/quiet.ts";
import { readKeptTranscript, sameSettledSnapshot, writeKeptTranscript } from "./kept-transcript.ts";
import {
  createTranscriptWarmer,
  openChatLoading,
  transcriptMark,
  warmableChats,
} from "./warm-transcripts.ts";
import type { TranscriptWarmer } from "./warm-transcripts.ts";

const KEEP_WAIT_MS = 1500;

const KEEP_MAX_WAIT_MS = 5000;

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

export function useWarmTranscripts(
  list: ChatsListChange | undefined,
  rows: readonly ChatsRow[],
): TranscriptWarmer {
  const { connection, store } = useHost();
  const live = useHostLive();
  const open = useSyncExternalStore(
    connection.state.subscribe,
    () => connection.state.get().kind === "open",
  );
  const [listWhileClosed, setListWhileClosed] = useState<ChatsListChange | undefined>(undefined);
  if (!open && listWhileClosed !== list) setListWhileClosed(list);
  const listSinceOpen = open && list !== undefined && list !== listWhileClosed;
  const [warmer] = useState(() =>
    createTranscriptWarmer({
      storage: store.kept,
      read: (chat, signal) => first(connection, "turns.watch", { chat, brief: true }, { signal }),
    }),
  );
  const key = listSinceOpen
    ? warmableChats(rows)
        .map((row) => `${row.id}@${row.status === "running" ? "running" : transcriptMark(row)}`)
        .join(",")
    : "";
  const start = useEffectEvent(() => warmer.warm(rows));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads the newest chats' transcripts off screen once the host has sent the chat list since the socket opened, and stops when it doesn't answer
  useEffect(() => {
    if (!live || key === "") return;
    void start();

    return () => warmer.stop();
  }, [warmer, live, key]);

  return warmer;
}

export function useOpenChatFirst(
  warmer: TranscriptWarmer,
  chat: IdChat,
  feed: FeedState<ChatsChange>,
  row: ChatsRow | undefined,
): void {
  const loading = openChatLoading(feed, row);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the open chat keeps its own transcript, so warming leaves it out while it is open
  useEffect(() => warmer.skip(chat), [warmer, chat]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- warming waits, and cancels its read, until the open chat has caught up with the server
  useEffect(() => (loading ? warmer.hold() : undefined), [warmer, loading]);
}
