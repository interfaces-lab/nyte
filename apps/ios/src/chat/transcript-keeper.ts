import { useEffect, useRef, useState } from "react";
import type { FeedState } from "@nyte-ai/sdk/react";
import type { ChatsChange, IdChat } from "@nyte-ai/sdk/server";
import { useHost } from "../computers/host-context.tsx";
import { debounced } from "../store/kept.ts";
import type { KeptStorage } from "../store/kept.ts";
import { useSaveWhenQuiet } from "../store/quiet.ts";
import {
  keptTranscript,
  readKeptTranscript,
  sameSettledSnapshot,
  writeKeptTranscript,
} from "./kept-transcript.ts";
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
 * Keeps what the server shows of `chat` for its next visit: once settled transcript state has been
 * quiet a moment, at most every few seconds while turns settle, and whenever the screen goes away
 * or the app leaves the foreground. Live-only streaming deltas are ignored because kept snapshots
 * strip `live`. Nothing is kept until the server's snapshot has arrived.
 */
export function useKeepTranscript(chat: IdChat, feed: FeedState<ChatsChange>): void {
  const { store } = useHost();
  const storage = store.kept;
  const [keeper] = useState(() => debounced({ wait: KEEP_WAIT_MS, maxWait: KEEP_MAX_WAIT_MS }));
  const snapshot = feed.status === "ready" ? feed.data : undefined;
  const lastScheduled = useRef<
    | { readonly storage: KeptStorage; readonly chat: IdChat; readonly snapshot: ChatsChange }
    | undefined
  >(undefined);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- schedules keeping settled server snapshots when non-live fields change; the debounce decides when it is written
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

    keeper.schedule(() => {
      writeKeptTranscript(storage, chat, keptTranscript({ snapshot }));
    });
  }, [chat, keeper, snapshot, storage]);

  useSaveWhenQuiet(() => keeper.flush());
}
