import type { ActivityRecord, ChatsRow } from "@nyte-ai/sdk/server";
import { runIsActive } from "@nyte-ai/sdk/view";

export const LISTED_CHATS = 5;

export function menuChats(
  rows: readonly ChatsRow[],
  records: readonly ActivityRecord[],
  now: number,
): {
  readonly listed: readonly {
    readonly id: string;
    readonly title: string;
    readonly detail: string;
  }[];
  readonly more: number;
} {
  const asking = new Set(
    records.flatMap((record) => (record.state === "blocked" ? [record.chat] : [])),
  );

  const chats = rows
    .filter((row) => row.parent === undefined && (asking.has(row.id) || runIsActive(row)))
    .map((row) => ({
      row,
      asks: asking.has(row.id),
      started: Date.parse(row.started_at ?? row.updated_at),
    }))
    .toSorted((a, b) => Number(b.asks) - Number(a.asks) || b.started - a.started)
    .map(({ row, asks, started }) => {
      const minutes = Math.floor((now - started) / 60_000);

      return {
        id: row.id,
        title: row.title === "" ? "New Chat" : row.title,
        detail: asks
          ? "Waiting for you"
          : minutes < 1
            ? "Working"
            : minutes < 60
              ? `Working for ${String(minutes)} min`
              : `Working for ${String(Math.floor(minutes / 60))} hr`,
      };
    });

  return { listed: chats.slice(0, LISTED_CHATS), more: Math.max(0, chats.length - LISTED_CHATS) };
}
