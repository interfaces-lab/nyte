import { chatDisplayTitle, parseTimestampMs } from "@nyte-ai/sdk/view";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import type { SavedHost } from "../computers/connection.ts";
import type { Attention } from "./attention.ts";

/** How many chats the activity lists under its headline. */
export const STORY_ROWS = 2;

export type StoryKind = "needsYou" | "working";

/**
 * What the Live Activity says, the same at every size: the compact count is the headline, and the
 * rows are the chats behind it.
 */
export interface Story {
  readonly kind: StoryKind;
  readonly headline: string;
  readonly compact: string;
  /** What follows the headline, such as "+1 more · +2 working". */
  readonly rest: string;
  readonly chats: readonly ChatsRow[];
  /** When the one working chat's run started, for a running clock. */
  readonly clock: number | undefined;
  readonly host: SavedHost | undefined;
  /** When the content stops being live; clocks end there. */
  readonly staleAt: number | undefined;
}

/** The story of `attention` on `host`, or undefined when nothing runs or waits. */
export function tellStory(
  attention: Attention,
  host: SavedHost | undefined,
  staleAt: number | undefined,
): Story | undefined {
  const { waiting, running } = attention;

  if (waiting.length > 0) {
    return {
      kind: "needsYou",
      headline: waiting.length === 1 ? "1 needs you" : `${String(waiting.length)} need you`,
      compact: String(waiting.length),
      rest: [
        overflowLabel(waiting.length),
        running.length > 0 ? `+${String(running.length)} working` : "",
      ]
        .filter((part) => part !== "")
        .join(" \u00B7 "),
      chats: waiting.slice(0, STORY_ROWS),
      clock: undefined,
      host,
      staleAt,
    };
  }

  if (running.length === 0) return undefined;

  const solo = running.length === 1 ? running[0] : undefined;

  return {
    kind: "working",
    headline: running.length === 1 ? "Working" : `${String(running.length)} working`,
    compact: String(running.length),
    rest: overflowLabel(running.length),
    chats: running.slice(0, STORY_ROWS),
    clock: solo?.started_at ? parseTimestampMs(solo.started_at) : undefined,
    host,
    staleAt,
  };
}

/** A key that changes whenever what the activity shows for `attention` changes. */
export function attentionKey(attention: Attention): string {
  return [
    ...attention.waiting.map((session) => `needsYou:${sessionKey(session)}`),
    ...attention.running.map((session) => `working:${sessionKey(session)}`),
  ].join(",");
}

/** One made-up chat, working or waiting, for the development menu's activity previews. */
export function previewAttention(kind: StoryKind): Attention {
  const start = new Date(Date.now() - 60_000).toISOString();
  const session: ChatsRow = {
    id: "preview",
    title: "Live Activity preview",
    created_at: start,
    updated_at: start,
    started_at: start,
    sequence: "0",
    status: "running",
    waiting: kind === "working" ? 0 : 1,
  };

  return kind === "working"
    ? { waiting: [], running: [session] }
    : { waiting: [session], running: [] };
}

function overflowLabel(count: number): string {
  return count > STORY_ROWS ? `+${String(count - STORY_ROWS)} more` : "";
}

function sessionKey(session: ChatsRow): string {
  return JSON.stringify([
    session.id,
    chatDisplayTitle(session),
    session.retrying,
    session.started_at,
  ]);
}
