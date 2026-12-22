import type { Connection } from "@nyte-ai/sdk/connect";
import { readTurns, turnsLag } from "@nyte-ai/sdk/react";
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { runIsActive } from "@nyte-ai/sdk/view";
import { useEffect, useEffectEvent, useRef } from "react";

export const RECENT_STILL = 12;
export const RECENT_RUNNING = 8;
export const RUNNING_GAP_MS = 3000;
const RETRY_MS = 30_000;

export function useWarmRecentChats(
  connection: Connection,
  rows: readonly ChatsRow[] | undefined,
): void {
  const wake = useRef<() => void>(() => undefined);
  const nextDue = useEffectEvent((retryAt: ReadonlyMap<IdChat, number>): ChatsRow | undefined => {
    const recent = rows ?? [];
    const due = (row: ChatsRow): boolean =>
      turnsLag(connection, row) > 0 && (retryAt.get(row.id) ?? 0) <= performance.now();
    const still = recent
      .filter((row) => !runIsActive(row))
      .slice(0, RECENT_STILL)
      .find(due);
    if (still !== undefined || document.visibilityState === "hidden") return still;

    return recent
      .filter(runIsActive)
      .slice(0, RECENT_RUNNING)
      .filter(due)
      .toSorted((a, b) => turnsLag(connection, b) - turnsLag(connection, a))[0];
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Reads the recent chats that are behind their rows into the feed pool, one at a time, so a click draws the chat as it is now.
  useEffect(() => {
    const stopped = new AbortController();
    const retryAt = new Map<IdChat, number>();
    let runningAt = 0;
    let reading = false;
    let timer: number | undefined;

    const read = async (row: ChatsRow): Promise<void> => {
      await readTurns(connection, row.id, stopped.signal).catch(() => undefined);
      if (stopped.signal.aborted) return;
      reading = false;
      const now = performance.now();
      if (turnsLag(connection, row) > 0) retryAt.set(row.id, now + RETRY_MS);
      if (runIsActive(row)) runningAt = now + RUNNING_GAP_MS;
      step();
    };
    const step = (): void => {
      if (reading) return;
      window.clearTimeout(timer);
      const row = nextDue(retryAt);
      if (row === undefined) return;
      const wait = runIsActive(row) ? runningAt - performance.now() : 0;
      if (wait > 0) {
        timer = window.setTimeout(step, wait);
        return;
      }
      reading = true;
      requestIdleCallback(() => void read(row));
    };
    wake.current = step;

    return () => {
      stopped.abort();
      window.clearTimeout(timer);
    };
  }, [connection]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- A row that moved can put its chat behind.
  useEffect(() => wake.current(), [connection, rows]);
}
