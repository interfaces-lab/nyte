import { api } from "@nyte-ai/sdk/server";
import type { ChatsChange, IdChat } from "@nyte-ai/sdk/server";
import { keptGroup, utf8Bytes } from "../store/kept.ts";
import type { KeptStorage } from "../store/kept.ts";

const KEPT_TRANSCRIPT_BYTES = 256 * 1024;

const FRAME_SLACK = 1024;

const FORMAT = 3;

type SettledKey =
  | "read_through"
  | "sequence"
  | "chat"
  | "head"
  | "turns"
  | "runs"
  | "earlier"
  | "inbox"
  | "waiting"
  | "waiting_ids";

type SettledSnapshot = ChatsChange & Record<Exclude<keyof ChatsChange, SettledKey | "live">, never>;

/**
 * Whether two snapshots hold the same objects in every field but `live`, the part still streaming.
 * The kept copy leaves `live` out, so a change there alone needs no write. The parameter type
 * stops compiling when `ChatsChange` gains a field this doesn't compare.
 */
export function sameSettledSnapshot(a: SettledSnapshot, b: SettledSnapshot): boolean {
  return (
    a === b ||
    (a.read_through === b.read_through &&
      a.sequence === b.sequence &&
      a.chat === b.chat &&
      a.head === b.head &&
      a.turns === b.turns &&
      a.runs === b.runs &&
      a.earlier === b.earlier &&
      a.inbox === b.inbox &&
      a.waiting === b.waiting &&
      a.waiting_ids === b.waiting_ids)
  );
}

const transcripts = keptGroup<ChatsChange>({
  name: "transcript",
  version: `${String(FORMAT)}:${String(api.revision)}`,
  limit: 20,
  maxBytes: KEPT_TRANSCRIPT_BYTES,
});

const EARLIER_KEY_BYTES = ',"earlier":'.length;

/** The snapshot kept for `chat`, or undefined when none is kept in the current format. */
export function readKeptTranscript(storage: KeptStorage, chat: IdChat): ChatsChange | undefined {
  return transcripts.read(storage, chat);
}

/**
 * Keeps `snapshot` for `chat` without its live stream, dropping its oldest turns until it fits
 * `maxBytes`. With older turns left out, the kept snapshot offers no earlier page, since its cursor
 * no longer meets the turns kept. Each turn is turned into JSON once, and that same text is both
 * measured and written. Returns false when the snapshot is too big to keep even without turns.
 */
export function writeKeptTranscript(
  storage: KeptStorage,
  chat: IdChat,
  snapshot: ChatsChange,
  maxBytes = KEPT_TRANSCRIPT_BYTES,
): boolean {
  const { live: _streaming, earlier, turns, ...rest } = snapshot;
  const frame = JSON.stringify({ ...rest, turns: [] });
  const frameBytes = utf8Bytes(frame);
  let room = maxBytes - frameBytes - FRAME_SLACK;
  let first = turns.length;
  const keptJson: string[] = [];
  let keptBytes = 0;

  while (first > 0) {
    const turn = turns[first - 1];
    if (turn === undefined) break;
    const text = JSON.stringify(turn);
    const bytes = utf8Bytes(text);

    if (bytes + 2 > room) break;
    room -= bytes + 2;
    first -= 1;
    keptJson.push(text);
    keptBytes += bytes;
  }

  keptJson.reverse();
  const body = `${frame.slice(0, -3)}[${keptJson.join(",")}]`;
  const commas = Math.max(keptJson.length - 1, 0);
  const bytes = frameBytes + keptBytes + commas;

  if (first > 0 || earlier === undefined) {
    return transcripts.writeSerialized(storage, chat, `${body}}`, bytes);
  }
  const earlierJson = JSON.stringify(earlier);

  return transcripts.writeSerialized(
    storage,
    chat,
    `${body},"earlier":${earlierJson}}`,
    bytes + EARLIER_KEY_BYTES + utf8Bytes(earlierJson),
  );
}
