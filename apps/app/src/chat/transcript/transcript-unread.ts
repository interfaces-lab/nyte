import type { MessageId } from "@nyte-ai/sdk";

export interface Reply {
  readonly id: MessageId;
  readonly at: number;
  readonly row: string;
}

export function observeVisit(
  boundary: number | null,
  active: boolean,
  replies: readonly Reply[],
): number | null {
  if (boundary === null) return active ? null : (replies.at(-1)?.at ?? -Infinity);

  return active && firstUnread(boundary, replies) === undefined ? null : boundary;
}

export function firstUnread(
  boundary: number | null | undefined,
  replies: readonly Reply[],
): Reply | undefined {
  return boundary == null ? undefined : replies.find((reply) => reply.at > boundary);
}
