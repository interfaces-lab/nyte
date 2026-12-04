import type { SessionInfo } from "@nyte-ai/sdk";
import { SessionInfoSchema } from "@nyte-ai/schema";
import { createMMKV } from "react-native-mmkv";
import { Type } from "typebox";
import { Value } from "typebox/value";

const inboxes = createMMKV({ id: "nyte.inbox" });

const SavedInboxSchema = Type.Object({
  savedAt: Type.Number(),
  sessions: Type.Array(Type.Unknown()),
  names: Type.Record(Type.String(), Type.String()),
});

export interface SavedInbox {
  /** When the host last confirmed these rows. */
  readonly savedAt: number;
  readonly sessions: readonly SessionInfo[];
  readonly names: ReadonlyMap<string, string>;
}

export function hasSavedInbox(url: string): boolean {
  return inboxes.contains(url);
}

export function readInbox(url: string): SavedInbox | undefined {
  const text = inboxes.getString(url);

  if (text === undefined) return undefined;
  const value = parseJson(text);

  if (!Value.Check(SavedInboxSchema, value)) return undefined;

  const sessions = value.sessions.flatMap((row) => {
    const result = SessionInfoSchema["~standard"].validate(row);

    return result instanceof Promise || result.issues !== undefined ? [] : [result.value];
  });

  return { savedAt: value.savedAt, sessions, names: new Map(Object.entries(value.names)) };
}

export function saveInbox(url: string, inbox: SavedInbox): void {
  inboxes.set(
    url,
    JSON.stringify({
      savedAt: inbox.savedAt,
      sessions: inbox.sessions,
      names: Object.fromEntries(inbox.names),
    }),
  );
}

export function forgetInbox(url: string): void {
  inboxes.remove(url);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
