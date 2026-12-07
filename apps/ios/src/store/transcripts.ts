import type {
  Delivery,
  HeadName,
  QueuedMessage,
  ReceiptId,
  SessionId,
  UserContent,
} from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { asId, SessionViewSchema } from "@nyte-ai/schema";
import { decodeSaved, encodeSaved, parsed, savedRecord } from "./saved.ts";
import type { KeyValue, Saved } from "./saved.ts";

/** How many chats a host's store keeps, the most recently opened first. */
export const CHAT_LIMIT = 30;

/** The most one saved chat may take, in UTF-8 bytes. */
export const CHAT_BYTES = 256 * 1024;

/** The most a host's saved chats may take together, in UTF-8 bytes. */
export const HOST_CHAT_BYTES = 8 * 1024 * 1024;

interface ChatEntry {
  readonly key: string;
  readonly session: string;
  readonly bytes: number;
  readonly openedAt: number;
}

const UNRESUMED_SEQ = 0;

const decodedCache = new Map<string, Saved<HeadView> | undefined>();

const encoder = new TextEncoder();

const chatIndex = savedRecord<readonly ChatEntry[]>("chats", (value) =>
  Array.isArray(value) ? value.filter(chatEntry) : undefined,
);

/** The host store key a chat's head is saved under. */
export function transcriptKey(session: SessionId, head: HeadName): string {
  return JSON.stringify(["chat", session, head]);
}

/** A saved chat as `text` holds it, or undefined when it doesn't read as one. Memoized by raw text. */
export function decodeTranscript(text: string | undefined): Saved<HeadView> | undefined {
  if (text === undefined) return undefined;

  if (decodedCache.has(text)) return decodedCache.get(text);
  const decoded = decodeSaved(text, (value) => parsed(SessionViewSchema, value));

  if (decodedCache.size >= 32) {
    const oldest = decodedCache.keys().next().value;

    if (oldest !== undefined) decodedCache.delete(oldest);
  }
  decodedCache.set(text, decoded);

  return decoded;
}

/** The chat as this iPhone last saved it, or undefined when it holds none that still reads. */
export function readTranscript(
  storage: KeyValue,
  session: SessionId,
  head: HeadName,
): Saved<HeadView> | undefined {
  const key = transcriptKey(session, head);
  const text = storage.getString(key);
  const saved = decodeTranscript(text);

  if (text !== undefined && saved === undefined) {
    storage.remove(key);
    dropChats(storage, (entry) => entry.key === key);
  }

  return saved;
}

/**
 * Saves the newest messages of `view` that fit in `CHAT_BYTES`, then drops the chats opened
 * longest ago past `CHAT_LIMIT` or `HOST_CHAT_BYTES`. A chat whose newest message alone is too
 * large isn't saved.
 */
export function saveTranscript(
  storage: KeyValue,
  session: SessionId,
  head: HeadName,
  saved: Saved<HeadView>,
): void {
  const key = transcriptKey(session, head);
  const fitted = fittedText(saved);

  if (fitted === undefined) {
    storage.remove(key);
    dropChats(storage, (entry) => entry.key === key);

    return;
  }

  storage.set(key, fitted.text);
  const entries = chatIndex.read(storage)?.value ?? [];
  const opened = entries.find((entry) => entry.key === key)?.openedAt ?? saved.savedAt;

  const next = [
    { key, session, bytes: fitted.bytes, openedAt: opened },
    ...entries.filter((entry) => entry.key !== key),
  ];

  const kept = keptEntries(next);

  for (const entry of next) {
    if (!kept.includes(entry)) storage.remove(entry.key);
  }

  chatIndex.write(storage, { savedAt: saved.savedAt, value: kept });
}

/** Marks a saved chat as just opened, so it is the last to go. */
export function touchTranscript(
  storage: KeyValue,
  session: SessionId,
  head: HeadName,
  openedAt: number,
): void {
  const key = transcriptKey(session, head);
  const entries = chatIndex.read(storage)?.value ?? [];

  if (!entries.some((entry) => entry.key === key)) return;

  chatIndex.write(storage, {
    savedAt: openedAt,
    value: entries.map((entry) => (entry.key === key ? { ...entry, openedAt } : entry)),
  });
}

/** Adds a message sent while the host is away to the saved chat, so it shows queued until the host's own view replaces it. */
export function queueInTranscript(
  storage: KeyValue,
  session: SessionId,
  head: HeadName,
  message: QueuedMessage,
): void {
  const saved = readTranscript(storage, session, head);

  if (saved === undefined) return;

  saveTranscript(storage, session, head, {
    savedAt: saved.savedAt,
    value: { ...saved.value, queue: [...saved.value.queue, message] },
  });
}

/** A message this iPhone sent that the host doesn't hold yet, as a saved chat shows it: unsent. */
export function unsentMessage({
  id,
  content,
  at,
  delivery,
}: {
  id: ReceiptId | string;
  content: UserContent;
  at: number;
  delivery: Delivery | undefined;
}): QueuedMessage {
  return {
    id: asId<"message">(id),
    turn: asId<"turn">(`pending:${id}`),
    at,
    kind: "user",
    content,
    source: { kind: "user" },
    delivery: delivery ?? "steer",
    status: { kind: "unsent", attempts: 0, retrying: null },
    siblings: { index: 0, count: 1, ids: [] },
  };
}

/**
 * Empty shell view for a chat that has neither a live snapshot nor a cached transcript yet, so the
 * chat screen mounts its real transcript and composer immediately with zero skeleton buffer.
 */
export const EMPTY_TRANSCRIPT: HeadView = {
  revision: null,
  activation: { kind: "active" },
  messages: [],
  queue: [],
  leadingPrompt: null,
  parts: [],
  turns: [],
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: null,
    total: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
  execution: { kind: "idle", lastRun: null },
  reportsHeld: false,
  background: [],
  configuration: { selected: null, effective: null },
  context: { tokens: 0, window: 0, lastRequest: null },
  changes: [],
  catalog: { commands: [], settings: [], skills: [], agents: [], tools: [] },
  seenThrough: null,
};

/**
 * The saved copy of a chat the host hasn't started yet: no history, idle, and its first message
 * unsent. The chat screen draws it at once, the way it draws any saved chat, until the host's own
 * view replaces it.
 */
export function startingTranscript(first: QueuedMessage): HeadView {
  return { ...EMPTY_TRANSCRIPT, queue: [first] };
}

/** Drops every saved head of a chat the host deleted. */
export function dropTranscripts(storage: KeyValue, session: SessionId): void {
  dropChats(storage, (entry) => entry.session === session);
}

function fittedText(
  saved: Saved<HeadView>,
): { readonly text: string; readonly bytes: number } | undefined {
  const all = Math.max(saved.value.messages.length, 1);

  for (let count = all; count >= 1; count = Math.floor(count / 2)) {
    const text = encodeSaved({ savedAt: saved.savedAt, value: newestMessages(saved.value, count) });
    const bytes = encoder.encode(text).byteLength;

    if (bytes <= CHAT_BYTES) return { text, bytes };
  }

  return undefined;
}

function newestMessages(view: HeadView, count: number) {
  if (count >= view.messages.length) return { ...view, seq: UNRESUMED_SEQ };
  const messages = view.messages.slice(-count);
  const firstTurn = messages[0]?.turn;
  const turnStart = view.turns.findIndex((turn) => turn.id === firstTurn);
  const shownParts = new Set(
    messages.flatMap((message) => (message.kind === "part" ? [message.part] : [])),
  );

  return {
    ...view,
    seq: UNRESUMED_SEQ,
    messages,
    leadingPrompt: null,
    turns: turnStart === -1 ? view.turns : view.turns.slice(turnStart),
    parts: view.parts.filter((part) => shownParts.has(part.id)),
  };
}

function keptEntries(entries: readonly ChatEntry[]): readonly ChatEntry[] {
  const newest = entries
    .toSorted((left, right) => right.openedAt - left.openedAt)
    .slice(0, CHAT_LIMIT);

  return newest.filter(
    (_, index) =>
      newest.slice(0, index + 1).reduce((total, entry) => total + entry.bytes, 0) <=
      HOST_CHAT_BYTES,
  );
}

function dropChats(storage: KeyValue, dropped: (entry: ChatEntry) => boolean): void {
  const entries = chatIndex.read(storage)?.value ?? [];
  const gone = entries.filter(dropped);

  for (const entry of gone) storage.remove(entry.key);

  if (gone.length > 0) {
    chatIndex.write(storage, {
      savedAt: Date.now(),
      value: entries.filter((entry) => !gone.includes(entry)),
    });
  }
}

function chatEntry(value: unknown): value is ChatEntry {
  return (
    typeof value === "object" &&
    value !== null &&
    "key" in value &&
    typeof value.key === "string" &&
    "session" in value &&
    typeof value.session === "string" &&
    "bytes" in value &&
    typeof value.bytes === "number" &&
    "openedAt" in value &&
    typeof value.openedAt === "number"
  );
}
