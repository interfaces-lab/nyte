import { savedRecord } from "../store/saved.ts";
import type { KeyValue } from "../store/saved.ts";
import type { TranscriptRow } from "./transcript.ts";

export interface MeasuredItem {
  readonly messageId: string;
  readonly row: TranscriptRow;
  readonly afterWork: boolean;
}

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

const heights = savedRecord<readonly ChatHeights[]>("chat-heights", (value) =>
  Array.isArray(value) ? value.filter(chatHeights).slice(0, CHAT_LIMIT) : undefined,
);

function chatHeights(value: unknown): value is ChatHeights {
  return (
    typeof value === "object" &&
    value !== null &&
    "scope" in value &&
    typeof value.scope === "string" &&
    "rows" in value &&
    Array.isArray(value.rows) &&
    value.rows.length <= ROW_LIMIT &&
    value.rows.every(
      (row: unknown) =>
        typeof row === "object" &&
        row !== null &&
        "key" in row &&
        typeof row.key === "string" &&
        "revision" in row &&
        Number.isInteger(row.revision) &&
        "height" in row &&
        typeof row.height === "number" &&
        Number.isFinite(row.height) &&
        row.height > 0,
    )
  );
}

/** Scoped within a host's own store. Width includes any pane and reading-column constraints. */
export function heightScope(
  session: string,
  head: string | undefined,
  width: number,
  fontScale: number,
  font: string,
) {
  return JSON.stringify([session, head, width, fontScale, font]);
}

function revision({ row, afterWork }: MeasuredItem): number | undefined {
  let text: string;
  if (row.kind === "answer" && !row.streaming) {
    text = row.text;
  } else if (row.kind === "user" && row.delivery.kind === "sent") {
    const content = row.content;
    if (typeof content === "string") text = content;
    else if (content.length === 1 && content[0]?.kind === "text") text = content[0].text;
    else return undefined;
  } else {
    return undefined;
  }
  let hash = row.kind === "user" ? 1 : row.activity === undefined ? 2 : 3;
  if (afterWork) hash += 3;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16_777_619);
  return hash;
}

/** Only retain measured heights for settled text. In-flight rows and attachments always measure afresh. */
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

/** Estimates are restored by message ID, even when earlier history changed the index. */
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
