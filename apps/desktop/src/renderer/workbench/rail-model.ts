import type { StoreUsage } from "@nyte-ai/sdk/server";
import { formatTokens } from "@nyte-ai/sdk/view";
import { useSyncExternalStore } from "react";
import { listenerSet } from "../lib/listener-set.ts";
import { formatUsd } from "../lib/usage-format.ts";
import type { ChangeTotals } from "./change-scopes.ts";
import type { WorkbenchViewKey } from "./model.ts";

export interface ChatSpend {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly tokens: number;
  readonly cost: number;
}

export function chatSpend(usages: readonly (StoreUsage | undefined)[]): ChatSpend {
  const sum = (read: (usage: StoreUsage) => number | undefined): number =>
    usages.reduce((total, usage) => total + ((usage && read(usage)) ?? 0), 0);

  const input = sum((usage) => usage.input);
  const output = sum((usage) => usage.output);
  const cacheRead = sum((usage) => usage.cache_read);
  const cacheWrite = sum((usage) => usage.cache_write);

  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    tokens: input + output + cacheRead + cacheWrite,
    cost: sum((usage) => usage.cost),
  };
}

export function spendLabel(spend: ChatSpend): string {
  return spend.cost > 0 ? formatUsd(spend.cost) : `${formatTokens(spend.tokens)} tokens`;
}

export function spendBreakdown(spend: ChatSpend): string {
  const lines = [
    spend.cost > 0 ? "Estimated at API prices" : `${formatTokens(spend.tokens)} tokens`,
    `Input ${formatTokens(spend.input)} · Output ${formatTokens(spend.output)}`,
  ];

  if (spend.cacheRead > 0 || spend.cacheWrite > 0) {
    lines.push(
      `Cache read ${formatTokens(spend.cacheRead)} · Write ${formatTokens(spend.cacheWrite)}`,
    );
  }

  return lines.join("\n");
}

const compact = new Set<WorkbenchViewKey>();

const compactChanges = listenerSet();

export function toggleRailCompact(folder: WorkbenchViewKey): void {
  if (!compact.delete(folder)) compact.add(folder);
  compactChanges.notify();
}

export function useRailCompact(folder: WorkbenchViewKey): boolean {
  const read = (): boolean => compact.has(folder);

  return useSyncExternalStore(compactChanges.subscribe, read, read);
}

export function changesSummary(totals: ChangeTotals): {
  readonly label: string;
  readonly changed: boolean;
  readonly added: number;
  readonly removed: number;
} {
  const files = totals.fileCount;
  const added = totals.stats?.added ?? 0;
  const removed = totals.stats?.removed ?? 0;

  const label =
    files === 0
      ? "No changes"
      : added + removed > 0
        ? "Changes"
        : `${String(files)} changed ${files === 1 ? "file" : "files"}`;

  return { label, changed: files > 0, added, removed };
}
