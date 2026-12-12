import type { ChatsRow } from "@nyte-ai/sdk/server";
import type { ChatMarks } from "@nyte-ai/sdk/view";

/** The chats that want the person now, and the ones whose agents are working. */
export interface Attention {
  readonly waiting: readonly ChatsRow[];
  readonly running: readonly ChatsRow[];
}

const listed = (row: ChatsRow) => row.archived !== true && row.parent === undefined;

/** A chat whose agent, or one it started, waits on the person. The one rule every surface uses. */
export function needsYou(row: ChatsRow, marks: ChatMarks): boolean {
  return listed(row) && marks(row) === "waiting";
}

/** A chat whose agent is running in the foreground, retries included. */
export function working(row: ChatsRow, marks: ChatMarks): boolean {
  const mark = marks(row);

  return listed(row) && (mark === "working" || mark === "retrying");
}

export function splitAttention(rows: readonly ChatsRow[], marks: ChatMarks): Attention {
  return {
    waiting: rows.filter((row) => needsYou(row, marks)),
    running: rows.filter((row) => working(row, marks)),
  };
}

/** The chat a glance should open: the first that needs the person, else the first working. */
export function leadingChat(attention: Attention): ChatsRow | undefined {
  return attention.waiting[0] ?? attention.running[0];
}
