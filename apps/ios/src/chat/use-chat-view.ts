import { useEffect, useEffectEvent, useRef } from "react";
import { useMMKVString } from "react-native-mmkv";
import { asId } from "@nyte-ai/schema";
import type { Delivery, HeadName, ReceiptId, SessionId, UserContent } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { useHost } from "../computers/host-context.tsx";
import { useChatRead } from "../computers/live.ts";
import type { ChatSnapshot } from "../computers/live.ts";
import { useSaveWhenQuiet } from "../store/quiet.ts";
import {
  decodeTranscript,
  queueInTranscript,
  saveTranscript,
  touchTranscript,
  transcriptKey,
  unsentMessage,
} from "../store/transcripts.ts";

export const MAIN_HEAD = asId<"head">("main");

/** A chat's head as this screen draws it: the host's view, or this iPhone's saved copy. */
export interface ChatView {
  readonly view: HeadView | undefined;
  /** Whether `view` came from the host's live store rather than this iPhone's saved copy. */
  readonly live: boolean;
  /** Whether `view` is current with the host; a saved copy or a stale view isn't. */
  readonly fresh: boolean;
  /** When what `view` shows was last current, while it isn't fresh. */
  readonly savedAt: number | undefined;
  readonly stopping: boolean;
  /** Why the host's view couldn't load, while nothing else shows. */
  readonly loadError: unknown;
  /** Shows a message sent while the host's view is missing as queued in the saved copy. */
  readonly queue: (id: ReceiptId, content: UserContent, delivery: Delivery | undefined) => void;
}

/**
 * Reads a chat's head from the host and keeps a copy on this iPhone. It saves the host's view when
 * a run ends, when the screen loses focus and when the app leaves the foreground, never per
 * streamed token, and reads the copy only while the host's view is missing. A chat the host hasn't
 * started yet isn't `following` the host: it shows the copy New Agent saved until the start lands.
 */
export function useChatView(
  session: SessionId,
  head: HeadName | undefined,
  following = true,
): ChatView {
  const { client, store } = useHost();
  const name = head ?? MAIN_HEAD;
  const read = useChatRead(client, following ? session : undefined, name);
  const live = read !== undefined && "view" in read ? read : undefined;
  const text = useMMKVString(transcriptKey(session, name), store.data)[0];
  const saved = live === undefined ? decodeTranscript(text) : undefined;
  const lastSaved = useRef<{ readonly key: string; readonly view: HeadView }>(undefined);
  const currentKey = transcriptKey(session, name);

  const save = () => {
    if (live === undefined) return;
    if (lastSaved.current?.key === currentKey && lastSaved.current.view === live.view) return;
    lastSaved.current = { key: currentKey, view: live.view };
    saveTranscript(store.records, session, name, { savedAt: currentAt(live), value: live.view });
  };

  const saveLatest = useEffectEvent(save);
  const settled = live?.freshness.kind === "fresh" && live.view.execution.kind === "idle";
  const hasLive = live !== undefined;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- marks the opened chat as most recent across iPad session switches
  useEffect(() => {
    touchTranscript(store.records, session, name, Date.now());
  }, [store.records, session, name]);

  useSaveWhenQuiet(save);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- saves on first live load and whenever a run settles so revisits never need a skeleton
  useEffect(() => {
    if (settled || hasLive) saveLatest();
  }, [settled, hasLive, currentKey]);

  return {
    view: live?.view ?? saved?.value,
    live: live !== undefined,
    fresh: live?.freshness.kind === "fresh",
    savedAt: live === undefined ? saved?.savedAt : staleSince(live),
    stopping: live !== undefined && live.stopping !== "no",
    loadError: read !== undefined && "error" in read ? read.error : undefined,
    queue(id, content, delivery) {
      queueInTranscript(
        store.records,
        session,
        name,
        unsentMessage({ id, content, at: Date.now(), delivery }),
      );
    },
  };
}

function currentAt(live: ChatSnapshot): number {
  return live.freshness.kind === "fresh" ? Date.now() : live.freshness.since;
}

function staleSince(live: ChatSnapshot): number | undefined {
  return live.freshness.kind === "stale" ? live.freshness.since : undefined;
}
