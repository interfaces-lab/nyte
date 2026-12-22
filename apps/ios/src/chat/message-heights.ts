import { Type } from "typebox";
import { Value } from "typebox/value";
import { savedRecord } from "../store/saved.ts";
import type { KeyValue } from "../store/saved.ts";
import type { TranscriptItem } from "./transcript-items.ts";
import { transcript } from "./transcript-sizes.ts";

export type MeasuredItem = TranscriptItem;

interface Measurement {
  readonly key: string;
  readonly revision: number;
  readonly height: number;
}

interface ChatHeights {
  readonly scope: string;
  readonly rows: readonly Measurement[];
}

const CHAT_LIMIT = 30;
const ROW_LIMIT = 20;

const ChatHeightsSchema = Type.Object({
  scope: Type.String(),
  rows: Type.Array(
    Type.Object({
      key: Type.String(),
      revision: Type.Integer(),
      height: Type.Number({ exclusiveMinimum: 0 }),
    }),
    { maxItems: ROW_LIMIT },
  ),
});

const heights = savedRecord<readonly ChatHeights[]>("chat-heights", (value) =>
  Array.isArray(value)
    ? value
        .filter((chat): chat is ChatHeights => Value.Check(ChatHeightsSchema, chat))
        .slice(0, CHAT_LIMIT)
    : undefined,
);

export function heightScope(chat: string, width: number, fontScale: number, font: string) {
  return JSON.stringify([chat, width, fontScale, font, transcript.bubbleBlock]);
}

function revision({ row, afterWork }: MeasuredItem): number | undefined {
  let text: string;
  if (row.kind === "answer" && !row.streaming) {
    text = row.text;
  } else if (row.kind === "user" && row.delivery.kind === "sent" && row.files.length === 0) {
    text = row.text;
  } else {
    return undefined;
  }
  let hash = row.kind === "user" ? 1 : row.activity === undefined ? 2 : 3;
  if (afterWork) hash += 3;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16_777_619);
  return hash;
}

export function createMessageHeights() {
  const measured = new Map<string, Measurement>();
  let current: string | undefined;
  let dirty = false;
  return {
    remember(scope: string, item: MeasuredItem, size: number) {
      if (current !== scope) {
        current = scope;
        measured.clear();
        dirty = false;
      }
      const hash = revision(item);
      if (hash === undefined || !Number.isFinite(size) || size <= 0) return;
      const key = item.messageId;
      dirty = true;
      measured.delete(key);
      measured.set(key, { key, revision: hash, height: size });
      if (measured.size > ROW_LIMIT) {
        const first = measured.keys().next().value;
        if (first !== undefined) measured.delete(first);
      }
    },
    save(storage: KeyValue, scope: string) {
      if (current !== scope || !dirty) return;
      const chats = heights.read(storage)?.value ?? [];
      const entry = { scope, rows: Array.from(measured.values()) };
      heights.write(storage, {
        savedAt: Date.now(),
        value: [entry, ...chats.filter((chat) => chat.scope !== scope)].slice(0, CHAT_LIMIT),
      });
      dirty = false;
    },
  };
}

export function matchingHeights(
  storage: KeyValue,
  scope: string,
  data: readonly MeasuredItem[],
): readonly Measurement[] {
  const rows = heights.read(storage)?.value.find((chat) => chat.scope === scope)?.rows;
  if (!rows?.length) return [];
  const candidates = new Map(rows.map((row) => [row.key, row]));
  const matches: Measurement[] = [];
  for (const item of data) {
    const saved = candidates.get(item.messageId);
    if (saved && saved.revision === revision(item)) matches.push(saved);
  }
  return matches;
}
