import type { Connection } from "@nyte-ai/sdk/connect";
import { useConnectionState } from "@nyte-ai/sdk/react";
import type { ChatsUsageList, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { findWorkspace } from "@nyte-ai/sdk/view";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffect, useState } from "react";
import { daysBetween, shiftDay } from "./usage-view.ts";
import type { UsageSnapshot, UsageTotals, UsageWindow } from "./usage-view.ts";

interface UsageRead {
  readonly key: string;
  readonly window: UsageWindow;
  readonly list: ChatsUsageList;
  readonly readAt: number;
}

export interface UsageQueryView {
  readonly read: UsageRead | undefined;
  readonly superseded: boolean;
  readonly error: Error | null;
  readonly isFetching: boolean;
  readonly refresh: () => void;
}

/** Reads the window's figures at once, and again when the window gets the focus or the server comes back. */
export function useUsageReport(connection: Connection, window: UsageWindow): UsageQueryView {
  const key = usageKey(window);
  const open = useConnectionState(connection, (state) => state.kind === "open");
  const [asked, setAsked] = useState(0);
  const asking = `${key}#${String(asked)}`;
  const [state, setState] = useState<{
    readonly read: UsageRead | undefined;
    readonly error: { readonly key: string; readonly error: Error } | undefined;
    readonly settled: string | undefined;
  }>({ read: undefined, error: undefined, settled: undefined });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Reads the window from the server whenever it or a refresh asks, and keeps the last good read while it does.
  useEffect(() => {
    let current = true;
    readUsageAndPriorPeriod(connection, window).then(
      (list) => {
        if (!current) return;
        setState({
          read: { key, window, list, readAt: Date.now() },
          error: undefined,
          settled: asking,
        });
      },
      (cause: unknown) => {
        if (!current) return;
        const error = cause instanceof Error ? cause : new Error(String(cause));
        setState((previous) => ({ ...previous, error: { key, error }, settled: asking }));
      },
    );
    return () => {
      current = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- asking names the window and the refresh.
  }, [connection, asking, open]);

  useMountEffect(() => {
    const again = (): void => setAsked((count) => count + 1);

    globalThis.addEventListener("focus", again);

    return () => globalThis.removeEventListener("focus", again);
  });

  return {
    read: state.read,
    superseded: state.read !== undefined && state.read.key !== key,
    error: state.error?.key === key ? state.error.error : null,
    isFetching: state.settled !== asking,
    refresh: () => setAsked((count) => count + 1),
  };
}

function usageKey(window: UsageWindow): string {
  return `${window.sinceDay ?? "all"}..${window.untilDay}`;
}

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

function readUsageAndPriorPeriod(
  connection: Connection,
  window: UsageWindow,
): Promise<ChatsUsageList> {
  const since =
    window.sinceDay === null
      ? undefined
      : shiftDay(window.sinceDay, -daysBetween(window.sinceDay, window.untilDay));

  return connection.call("usage.list", {
    ...(since === undefined ? {} : { since }),
    until: window.untilDay,
    zone: ZONE,
  });
}

/** The figures as the page draws them, with the period before them added up apart. */
export function toSnapshot(
  read: UsageRead,
  workspaces: readonly WorkspacesWorkspace[],
): UsageSnapshot {
  const { list, window } = read;
  const where = (folder: string | undefined): string | null =>
    findWorkspace(folder, workspaces)?.path ?? null;
  const folders = new Map(list.chats.map((chat) => [chat.id, where(chat.project ?? chat.folder)]));
  const previous = { cost: 0, tokens: 0 };
  const entries: UsageSnapshot["entries"][number][] = [];

  for (const entry of list.entries) {
    const usage = entry.usage;
    const input = usage.input ?? 0;
    const cacheRead = usage.cache_read ?? 0;
    const totals: UsageTotals = {
      input,
      output: usage.output ?? 0,
      cacheRead,
      cacheWrite: usage.cache_write ?? 0,
      tokens: input + (usage.output ?? 0) + cacheRead + (usage.cache_write ?? 0),
      cost: usage.cost ?? 0,
    };

    if (window.sinceDay !== null && entry.day < window.sinceDay) {
      previous.cost += totals.cost;
      previous.tokens += totals.tokens;
      continue;
    }

    entries.push({
      day: entry.day,
      subject: {
        kind: "model",
        provider: entry.model.provider,
        model: entry.model.id === "" ? "Unknown model" : entry.model.id,
      },
      sessionId: entry.chat,
      workspacePath: folders.get(entry.chat) ?? null,
      totals,
    });
  }

  return {
    entries,
    sessions: list.chats.map((chat) => ({
      sessionId: chat.id,
      name: chat.title,
      workspacePath: folders.get(chat.id) ?? null,
    })),
    earliestDay: list.first,
    previous: window.sinceDay === null ? undefined : previous,
    readAt: read.readAt,
  };
}
