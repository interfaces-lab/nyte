import type { SessionInfo } from "@nyte-ai/sdk";
import { sessionMark } from "@nyte-ai/plugin/client/presentation";

/**
 * The Inbox's first page of chats. The Live Activity, the waiting banner and Siri's catalog read
 * this same window, so they share one live list with the Inbox.
 */
export const INBOX_WINDOW = { parents: { kind: "roots" }, limit: 50 } as const;

/** The chats that want the person now, and the ones whose agents are working. */
export interface Attention {
  readonly waiting: readonly SessionInfo[];
  readonly running: readonly SessionInfo[];
}

/** A chat whose agent waits on the person, such as for an answer or an approval. The one rule every surface uses. */
export function needsYou(session: SessionInfo): boolean {
  return !session.archived && sessionMark(session) === "waiting";
}

/** A chat whose agent is running in the foreground, retries included. */
export function working(session: SessionInfo): boolean {
  const mark = sessionMark(session);

  return !session.archived && (mark === "working" || mark === "retrying");
}

export function splitAttention(sessions: readonly SessionInfo[]): Attention {
  return { waiting: sessions.filter(needsYou), running: sessions.filter(working) };
}

/** The chat a glance should open: the first that needs the person, else the first working. */
export function leadingChat(attention: Attention): SessionInfo | undefined {
  return attention.waiting[0] ?? attention.running[0];
}
