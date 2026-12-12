import type { IdEntry } from "../server/client.ts";

/** A reply in the transcript and the sequence it was written at. */
export interface Reply {
  readonly id: IdEntry;
  /** The sequence the reply was written at, which the chat's `read_through` compares with. */
  readonly at: number;
  readonly row: string;
}

/** The unread boundary to keep while the owner visits a chat. */
export function observeVisit(
  boundary: number | null,
  active: boolean,
  replies: readonly Reply[],
): number | null {
  if (boundary === null) return active ? null : (replies.at(-1)?.at ?? -Infinity);

  return active && firstUnread(boundary, replies) === undefined ? null : boundary;
}

/** The first reply written after the boundary, where the transcript scrolls to. */
export function firstUnread(
  boundary: number | null | undefined,
  replies: readonly Reply[],
): Reply | undefined {
  return boundary == null ? undefined : replies.find((reply) => reply.at > boundary);
}
