import { Type } from "typebox";
import { Value } from "typebox/value";
import type { FeedState } from "@nyte-ai/sdk/react";
import { schemaHash } from "@nyte-ai/sdk/server";
import type { ChatsChange, ChatsWorkChange, IdChat, IdEntry } from "@nyte-ai/sdk/server";
import { ChatsChangeSchema, ChatsWorkChangeSchema } from "../store/feed-schemas.gen.ts";
import { keptGroup, utf8Bytes } from "../store/kept.ts";
import type { KeptStorage } from "../store/kept.ts";

/** How many chats keep their transcript: the ones kept most recently. */
export const KEPT_TRANSCRIPTS = 20;

/** The most one chat's kept transcript takes in the host store, as JSON. */
export const KEPT_TRANSCRIPT_BYTES = 256 * 1024;

const FRAME_SLACK = 1024;

const FORMAT = 1;

/** One turn's steps as the transcript was last drawn from them. */
export interface KeptWork {
  readonly turn: IdEntry;
  readonly data: ChatsWorkChange;
}

/**
 * What a chat's transcript was last drawn from: its `turns.watch` snapshot and the steps of its
 * turns, without the live items still streaming then. It draws stale until the server answers.
 */
export interface KeptTranscript {
  readonly snapshot: ChatsChange;
  readonly work: readonly KeptWork[];
}

const KeptTranscriptSchema = Type.Object({
  snapshot: ChatsChangeSchema,
  work: Type.Array(Type.Object({ turn: Type.String(), data: ChatsWorkChangeSchema })),
});

const transcripts = keptGroup<KeptTranscript>({
  name: "transcript",
  version: `${String(FORMAT)}:${schemaHash}`,
  limit: KEPT_TRANSCRIPTS,
  maxBytes: KEPT_TRANSCRIPT_BYTES,
  decode: (value) => (Value.Check(KeptTranscriptSchema, value) ? value : undefined),
});

export function readKeptTranscript(storage: KeptStorage, chat: IdChat): KeptTranscript | undefined {
  return transcripts.read(storage, chat)?.value;
}

export function writeKeptTranscript(
  storage: KeptStorage,
  chat: IdChat,
  kept: KeptTranscript,
  savedAt = Date.now(),
): boolean {
  return transcripts.write(storage, chat, { savedAt, value: kept });
}

/** The chats whose transcripts are kept, most recently kept first. */
export function keptTranscriptChats(storage: KeptStorage): readonly string[] {
  return transcripts.ids(storage);
}

/**
 * What to keep of a chat the server just showed: the snapshot and each turn's steps read so far,
 * without live items, and only the newest turns that fit in `maxBytes`. With older turns left out,
 * the kept snapshot offers no earlier page, since its cursor no longer meets the turns kept.
 */
export function keptTranscript({
  snapshot,
  work,
  maxBytes = KEPT_TRANSCRIPT_BYTES,
}: {
  snapshot: ChatsChange;
  work: ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>>;
  maxBytes?: number;
}): KeptTranscript {
  const { live: _streaming, earlier, ...settled } = snapshot;
  const turns = settled.turns.map((turn) => {
    const steps = work.get(turn.id);
    const bytes = utf8Bytes(JSON.stringify(turn));

    if (steps?.status !== "ready") return { turn, work: undefined, bytes };
    const { live: _items, ...data } = steps.data;
    const kept: KeptWork = { turn: turn.id, data };

    return { turn, work: kept, bytes: bytes + utf8Bytes(JSON.stringify(kept)) };
  });
  const frame = utf8Bytes(
    JSON.stringify({ v: "", savedAt: 0, value: { snapshot: { ...settled, turns: [] }, work: [] } }),
  );
  let room = maxBytes - frame - FRAME_SLACK;
  let first = turns.length;

  while (first > 0) {
    const bytes = (turns[first - 1]?.bytes ?? 0) + 2;

    if (bytes > room) break;
    room -= bytes;
    first -= 1;
  }

  const shown = turns.slice(first);

  return {
    snapshot: {
      ...settled,
      turns: shown.map((one) => one.turn),
      ...(first === 0 && earlier !== undefined ? { earlier } : {}),
    },
    work: shown.flatMap((one) => (one.work === undefined ? [] : [one.work])),
  };
}

/**
 * Each turn's steps to draw: the server's once it has read them on this visit, else the steps
 * kept from the last one, else still loading. `kept` says whether any turn draws kept steps.
 */
export function withKeptWork(
  live: ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>>,
  kept: KeptTranscript | undefined,
): {
  readonly work: ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>>;
  readonly kept: boolean;
} {
  if (kept === undefined || kept.work.length === 0) return { work: live, kept: false };
  const keptSteps = new Map(kept.work.map((one) => [one.turn, one.data]));
  let used = false;
  const work = new Map<IdEntry, FeedState<ChatsWorkChange>>();

  for (const [turn, state] of live) {
    const data = keptSteps.get(turn);

    if ((state.status === "loading" || state.status === "idle") && data !== undefined) {
      used = true;
      work.set(turn, { status: "ready", data });
    } else {
      work.set(turn, state);
    }
  }

  return { work, kept: used };
}
