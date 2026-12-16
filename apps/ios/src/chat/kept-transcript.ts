import { schemaHash } from "@nyte-ai/sdk/server";
import type { ChatsChange, IdChat } from "@nyte-ai/sdk/server";
import { keptGroup, utf8Bytes } from "../store/kept.ts";
import type { KeptStorage } from "../store/kept.ts";

const KEPT_TRANSCRIPT_BYTES = 256 * 1024;

const FRAME_SLACK = 1024;

const FORMAT = 2;

export interface KeptTranscript {
  readonly snapshot: ChatsChange;
}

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

/** Whether two server snapshots carry identical settled (non-live) data. */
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

const transcripts = keptGroup<KeptTranscript>({
  name: "transcript",
  version: `${String(FORMAT)}:${schemaHash}`,
  limit: 20,
  maxBytes: KEPT_TRANSCRIPT_BYTES,
});

const EARLIER_KEY_BYTES = ',"earlier":'.length;

interface SerializedTranscript {
  readonly text: string;
  readonly bytes: number;
}

const serialized = new WeakMap<KeptTranscript, SerializedTranscript>();

export function readKeptTranscript(storage: KeptStorage, chat: IdChat): KeptTranscript | undefined {
  return transcripts.read(storage, chat);
}

export function writeKeptTranscript(
  storage: KeptStorage,
  chat: IdChat,
  kept: KeptTranscript,
): boolean {
  const ready = serialized.get(kept);
  if (ready !== undefined) {
    return transcripts.writeSerialized(storage, chat, ready.text, ready.bytes);
  }
  return transcripts.write(storage, chat, kept);
}

export function keptTranscript({
  snapshot,
  maxBytes = KEPT_TRANSCRIPT_BYTES,
}: {
  snapshot: ChatsChange;
  maxBytes?: number;
}): KeptTranscript {
  const { live: _streaming, earlier, turns: allTurns, ...rest } = snapshot;
  const frameText = JSON.stringify({ snapshot: { ...rest, turns: [] } });
  const frameBytes = utf8Bytes(frameText);
  let room = maxBytes - frameBytes - FRAME_SLACK;
  let first = allTurns.length;
  const keptJson: string[] = [];
  let keptBytes = 0;

  while (first > 0) {
    const turn = allTurns[first - 1];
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
  const keptEarlier = first === 0 && earlier !== undefined ? earlier : undefined;
  const result: KeptTranscript = {
    snapshot: {
      ...rest,
      turns: allTurns.slice(first),
      ...(keptEarlier === undefined ? {} : { earlier: keptEarlier }),
    },
  };

  if (frameText.endsWith("[]}}")) {
    const commas = keptJson.length > 1 ? keptJson.length - 1 : 0;
    const body = keptJson.join(",");
    if (keptEarlier === undefined) {
      serialized.set(result, {
        text: `${frameText.slice(0, -4)}[${body}]}}`,
        bytes: frameBytes + keptBytes + commas,
      });
    } else {
      const earlierJson = JSON.stringify(keptEarlier);
      serialized.set(result, {
        text: `${frameText.slice(0, -4)}[${body}],"earlier":${earlierJson}}}`,
        bytes: frameBytes + keptBytes + commas + EARLIER_KEY_BYTES + utf8Bytes(earlierJson),
      });
    }
  }

  return result;
}
