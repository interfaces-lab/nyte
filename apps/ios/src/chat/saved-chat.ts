import { useEffect, useEffectEvent, useRef } from "react";
import { useMMKVString } from "react-native-mmkv";
import { asId } from "@nyte-ai/schema";
import type { Delivery, HeadName, ReceiptId, SessionId, UserContent } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { useHost } from "../computers/host-context.tsx";
import type { ChatSnapshot } from "../computers/live.ts";
import { useSaveWhenQuiet } from "../store/quiet.ts";
import {
  decodeTranscript,
  queueInTranscript,
  saveTranscript,
  touchTranscript,
  transcriptKey,
} from "../store/transcripts.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";

export interface SavedChat {
  /** The chat as this iPhone saved it, drawn while the host's view hasn't arrived. */
  readonly view: HeadView | undefined;
  readonly savedAt: number | undefined;
  /** Shows a message sent without the host's view as queued in the saved chat. */
  readonly queue: (id: ReceiptId, content: UserContent, delivery: Delivery | undefined) => void;
}

/**
 * The chat's saved copy in the host store. It saves the host's view when a run ends, when the
 * screen loses focus and when the app leaves the foreground, never per streamed token, and reads
 * the copy only while the host's view is missing.
 */
export function useSavedChat(
  session: SessionId,
  head: HeadName,
  live: ChatSnapshot | undefined,
): SavedChat {
  const store = useHost().store;
  const text = useMMKVString(transcriptKey(session, head), store.data)[0];
  const missing = live === undefined;
  const saved = missing ? decodeTranscript(text) : undefined;
  const lastSaved = useRef<HeadView>(undefined);

  const save = () => {
    if (live === undefined || live.view === lastSaved.current) return;
    lastSaved.current = live.view;
    const savedAt = live.freshness.kind === "fresh" ? Date.now() : live.freshness.since;
    saveTranscript(store.records, session, head, { savedAt, value: live.view });
  };

  const saveLatest = useEffectEvent(save);
  const settled = live?.freshness.kind === "fresh" && live.view.execution.kind === "idle";

  useMountEffect(() => touchTranscript(store.records, session, head, Date.now()));
  useSaveWhenQuiet(save);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- saves the chat when its run ends
  useEffect(() => {
    if (settled) saveLatest();
  }, [settled]);

  return {
    view: saved?.value,
    savedAt: saved?.savedAt,
    queue(id, content, delivery) {
      queueInTranscript(store.records, session, head, {
        id: asId<"message">(id),
        turn: asId<"turn">(`pending:${id}`),
        at: Date.now(),
        kind: "user",
        content,
        source: { kind: "user" },
        delivery: delivery ?? "steer",
        status: { kind: "unsent", attempts: 0, retrying: null },
        siblings: { index: 0, count: 1, ids: [] },
      });
    },
  };
}
