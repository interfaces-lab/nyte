import type { IdEntry } from "../server/client.ts";

export interface Reply {
  readonly id: IdEntry;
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

export function visitBoundary({
  visit,
  readThrough,
  settled,
  looking,
  replies,
}: {
  readonly visit: number | null | undefined;
  readonly readThrough: string | undefined;
  readonly settled: boolean;
  readonly looking: boolean;
  readonly replies: readonly Reply[];
}): number | null | undefined {
  if (!settled || readThrough === undefined) return visit;
  const opened = visit === undefined ? (readThrough === "0" ? null : Number(readThrough)) : visit;

  return observeVisit(opened, looking, replies);
}
