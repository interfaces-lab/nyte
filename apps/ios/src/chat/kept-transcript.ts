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

const transcripts = keptGroup<KeptTranscript>({
  name: "transcript",
  version: `${String(FORMAT)}:${schemaHash}`,
  limit: 20,
  maxBytes: KEPT_TRANSCRIPT_BYTES,
});

export function readKeptTranscript(storage: KeptStorage, chat: IdChat): KeptTranscript | undefined {
  return transcripts.read(storage, chat);
}

export function writeKeptTranscript(
  storage: KeptStorage,
  chat: IdChat,
  kept: KeptTranscript,
): boolean {
  return transcripts.write(storage, chat, kept);
}

export function keptTranscript({
  snapshot,
  maxBytes = KEPT_TRANSCRIPT_BYTES,
}: {
  snapshot: ChatsChange;
  maxBytes?: number;
}): KeptTranscript {
  const { live: _streaming, earlier, ...settled } = snapshot;
  const bytes = settled.turns.map((turn) => utf8Bytes(JSON.stringify(turn)));
  const frame = utf8Bytes(JSON.stringify({ snapshot: { ...settled, turns: [] } }));
  let room = maxBytes - frame - FRAME_SLACK;
  let first = bytes.length;

  while (first > 0) {
    const turn = (bytes[first - 1] ?? 0) + 2;

    if (turn > room) break;
    room -= turn;
    first -= 1;
  }

  return {
    snapshot: {
      ...settled,
      turns: settled.turns.slice(first),
      ...(first === 0 && earlier !== undefined ? { earlier } : {}),
    },
  };
}
