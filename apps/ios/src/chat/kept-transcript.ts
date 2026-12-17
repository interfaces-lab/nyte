import { schemaHash } from "@nyte-ai/sdk/server";
import type { ChatsChange, IdChat } from "@nyte-ai/sdk/server";
import { keptGroup, utf8Bytes } from "../store/kept.ts";
import type { KeptStorage } from "../store/kept.ts";

const KEPT_TRANSCRIPT_BYTES = 256 * 1024;

const FRAME_SLACK = 1024;

const FORMAT = 3;

const transcripts = keptGroup<ChatsChange>({
  name: "transcript",
  version: `${String(FORMAT)}:${schemaHash}`,
  limit: 20,
  maxBytes: KEPT_TRANSCRIPT_BYTES,
});

export function readKeptTranscript(storage: KeptStorage, chat: IdChat): ChatsChange | undefined {
  return transcripts.read(storage, chat);
}

export function writeKeptTranscript(
  storage: KeptStorage,
  chat: IdChat,
  snapshot: ChatsChange,
  maxBytes = KEPT_TRANSCRIPT_BYTES,
): boolean {
  const { live: _streaming, earlier, ...settled } = snapshot;
  const bytes = settled.turns.map((turn) => utf8Bytes(JSON.stringify(turn)));
  const frame = utf8Bytes(JSON.stringify({ ...settled, turns: [] }));
  let room = maxBytes - frame - FRAME_SLACK;
  let first = bytes.length;

  while (first > 0) {
    const turn = (bytes[first - 1] ?? 0) + 2;

    if (turn > room) break;
    room -= turn;
    first -= 1;
  }

  return transcripts.write(storage, chat, {
    ...settled,
    turns: settled.turns.slice(first),
    ...(first === 0 && earlier !== undefined ? { earlier } : {}),
  });
}
