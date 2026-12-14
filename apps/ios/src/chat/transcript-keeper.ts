import { useEffect, useEffectEvent, useState } from "react";
import type { FeedState } from "@nyte-ai/sdk/react";
import type { ChatsChange, ChatsWorkChange, IdChat, IdEntry } from "@nyte-ai/sdk/server";
import { useHost } from "../computers/host-context.tsx";
import { debounced } from "../store/kept.ts";
import { useSaveWhenQuiet } from "../store/quiet.ts";
import { keptTranscript, readKeptTranscript, writeKeptTranscript } from "./kept-transcript.ts";
import type { KeptTranscript } from "./kept-transcript.ts";

const KEEP_WAIT_MS = 1500;

const KEEP_MAX_WAIT_MS = 5000;

/** The transcript kept for `chat` on its last visit, read as the chat opens. */
export function useKeptTranscript(chat: IdChat): KeptTranscript | undefined {
  const { store } = useHost();
  const key = `${store.id}/${chat}`;
  const [read, setRead] = useState(() => ({ key, kept: readKeptTranscript(store.kept, chat) }));

  if (read.key === key) return read.kept;
  const next = { key, kept: readKeptTranscript(store.kept, chat) };
  setRead(next);

  return next.kept;
}

/**
 * Keeps what the server shows of `chat` for its next visit: once the transcript has been quiet a
 * moment, at most every few seconds while it streams, and whenever the screen goes away or the
 * app leaves the foreground. Nothing is kept until the server's snapshot has arrived.
 */
export function useKeepTranscript(
  chat: IdChat,
  feed: FeedState<ChatsChange>,
  work: ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>>,
): void {
  const { store } = useHost();
  const [keeper] = useState(() => debounced({ wait: KEEP_WAIT_MS, maxWait: KEEP_MAX_WAIT_MS }));
  const snapshot = feed.status === "ready" ? feed.data : undefined;

  const schedule = useEffectEvent(() => {
    if (snapshot === undefined) return;
    const storage = store.kept;

    keeper.schedule(() => {
      writeKeptTranscript(storage, chat, keptTranscript({ snapshot, work }));
    });
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- each render with the server's snapshot schedules keeping it; the debounce decides when it is written
  useEffect(() => schedule());

  useSaveWhenQuiet(() => keeper.flush());
}
