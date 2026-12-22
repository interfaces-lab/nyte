import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsUsageList, ModelsView, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { useEffect, useState } from "react";
import { findWorkspace, modelVariants } from "@nyte-ai/sdk/view";
import { daysBetween, shiftDay } from "./usage-view.ts";
import type { ListPrice, UsageSnapshot, UsageTotals, UsageWindow } from "./usage-view.ts";

interface UsageRead {
  readonly key: string;
  readonly window: UsageWindow;
  readonly list: ChatsUsageList;
  readonly readAt: number;
}

interface UsageQueryView {
  readonly read: UsageRead | undefined;
  readonly superseded: boolean;
  readonly error: Error | null;
  readonly isFetching: boolean;
  readonly refresh: () => void;
}

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

function usageKey(window: UsageWindow): string {
  return `${window.sinceDay ?? "all"}..${window.untilDay}`;
}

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

export function useUsageReport(connection: Connection, window: UsageWindow): UsageQueryView {
  const key = usageKey(window);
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
  }, [connection, asking]);

  return {
    read: state.read,
    superseded: state.read !== undefined && state.read.key !== key,
    error: state.error?.key === key ? state.error.error : null,
    isFetching: state.settled !== asking,
    refresh: () => setAsked((count) => count + 1),
  };
}

/**
 * The catalog's list prices, keyed by `provider/model`. A model's mode variants share its prices.
 * Models without a price are left out.
 */
export function listPrices(view: ModelsView | undefined): ReadonlyMap<string, ListPrice> {
  return new Map(
    (view?.providers ?? []).flatMap((provider) =>
      provider.models.flatMap(({ cost, ...model }) => {
        if (cost === undefined) return [];
        const price = { input: cost.input, output: cost.output, cacheRead: cost.cache_read };

        return [model, ...modelVariants(provider.id, model).map((variant) => variant.ref)].map(
          ({ id }) => [`${provider.id}/${id}`, price] as const,
        );
      }),
    ),
  );
}

/**
 * Puts what `usage.list` read in the shape the usage pages derive from: entries before the window
 * add up to `previous`, each chat counts toward the workspace its folder is in, and cache savings
 * are priced at the model's list prices.
 */
export function toSnapshot(
  read: UsageRead,
  workspaces: readonly WorkspacesWorkspace[],
  prices: ReadonlyMap<string, ListPrice>,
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
    const price = prices.get(`${entry.model.provider}/${entry.model.id}`);
    const totals: UsageTotals = {
      input,
      output: usage.output ?? 0,
      cacheRead,
      cacheWrite: usage.cache_write ?? 0,
      tokens: input + (usage.output ?? 0) + cacheRead + (usage.cache_write ?? 0),
      cost: usage.cost ?? 0,
      cacheSavings:
        price === undefined ? 0 : (cacheRead * Math.max(price.input - price.cacheRead, 0)) / 1e6,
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
