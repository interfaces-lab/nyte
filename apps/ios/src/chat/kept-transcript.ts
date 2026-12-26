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

type PassingKey = "live" | "withdrawn";

type SettledSnapshot = ChatsChange &
  Record<Exclude<keyof ChatsChange, SettledKey | PassingKey>, never>;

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
  limit: 40,
  maxBytes: KEPT_TRANSCRIPT_BYTES,
});

const marks = keptGroup<Readonly<Record<string, string>>>({
  name: "transcript-marks",
  version: `${String(FORMAT)}:${String(api.revision)}`,
  limit: 1,
  maxBytes: 16 * 1024,
});

const MARKS = "marks";

const EARLIER_KEY_BYTES = ',"earlier":'.length;

export function hasKeptTranscript(storage: KeptStorage, chat: IdChat): boolean {
  return transcripts.has(storage, chat);
}

export function readTranscriptMarks(storage: KeptStorage): ReadonlyMap<IdChat, string> {
  return new Map(Object.entries(marks.read(storage, MARKS) ?? {}));
}

export function writeTranscriptMarks(
  storage: KeptStorage,
  read: ReadonlyMap<IdChat, string>,
): void {
  const held = [...read].filter(([chat]) => transcripts.has(storage, chat));

  marks.write(storage, MARKS, Object.fromEntries(held));
}

export function readKeptTranscript(storage: KeptStorage, chat: IdChat): ChatsChange | undefined {
  return transcripts.read(storage, chat);
}

export function writeKeptTranscript(
  storage: KeptStorage,
  chat: IdChat,
  snapshot: ChatsChange,
  maxBytes = KEPT_TRANSCRIPT_BYTES,
): boolean {
  const { live: _streaming, withdrawn: _back, earlier, turns, ...rest } = snapshot;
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
