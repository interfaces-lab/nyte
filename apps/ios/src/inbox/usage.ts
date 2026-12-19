import type { ChatsUsageList, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { findWorkspace, formatTokens } from "@nyte-ai/sdk/view";

/** What the Usage tab counts: dollars spent, or tokens read and written. */
export type Measure = "cost" | "tokens";

/**
 * The last `count` calendar days up to the day of `now`, oldest first, as `YYYY-MM-DD` dates in the
 * phone's time zone. These are the days `usage.list` buckets by.
 */
export function usageDays(now: number, count: number) {
  const date = new Date(now);
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate() + i + 1 - count))
      .toISOString()
      .slice(0, 10),
  );
}

/** A `YYYY-MM-DD` day in the person's locale: "Mar 4", or "Tue" with `weekday`. */
export function usageLabel(day: string, weekday = false) {
  return new Date(`${day}T12:00:00`).toLocaleDateString(
    undefined,
    weekday ? { weekday: "short" } : { month: "short", day: "numeric" },
  );
}

/**
 * An amount as the Usage tab shows it: a token count, or dollars to the cent, with a cost under a
 * cent as "<$0.01".
 */
export function usageValue(value: number, measure: Measure) {
  if (measure === "tokens") return formatTokens(value);
  return value > 0 && value < 0.01 ? "<$0.01" : `$${value.toFixed(2)}`;
}

/**
 * Sums a `usage.list` result over `days` for the Usage tab, in `measure`.
 *
 * The chart gets one bar per day, or per week when `days` spans 90 days, each split into the top
 * three models and the rest. With `selected`, the bar of one day or week, the totals, the model
 * legend and the chat and folder amounts cover that bar alone. The result holds the `cost` and
 * `tokens` totals, whether any entry lacked a cost (`missingCost`), the `bars`, the `legend`, the
 * amount per workspace ID in `folders` (`""` for chats outside every workspace) and the chats
 * ranked by amount in `chatRows`.
 */
export function usageReport(
  list: ChatsUsageList,
  days: readonly string[],
  workspaces: readonly WorkspacesWorkspace[],
  measure: Measure,
  selected: string | undefined,
) {
  const buckets = new Map<string, Map<string, number>>();
  const periods = days.map((day, index) => {
    const start = days.length === 90 ? index - (index % 7) : index;
    const key = days[start];
    if (!buckets.has(key)) buckets.set(key, new Map());
    return [day, key] as const;
  });
  const byDay = new Map(periods);
  const models = new Map<string, number>();
  const selectedModels = new Map<string, number>();
  const chats = new Map<string, number>();
  const folders = new Map<string, number>();
  let tokens = 0;
  let cost = 0;
  let missingCost = false;

  for (const entry of list.entries) {
    const key = byDay.get(entry.day);
    if (key === undefined) continue;
    const { usage, model } = entry;
    const count =
      (usage.input ?? 0) + (usage.output ?? 0) + (usage.cache_read ?? 0) + (usage.cache_write ?? 0);
    const value = measure === "tokens" ? count : (usage.cost ?? 0);
    const name = model.id || model.provider || "Unknown model";
    const bucket = buckets.get(key);
    bucket?.set(name, (bucket.get(name) ?? 0) + value);
    models.set(name, (models.get(name) ?? 0) + value);
    if (selected !== undefined && key !== selected) continue;
    tokens += count;
    cost += usage.cost ?? 0;
    if (usage.cost === undefined) missingCost = true;
    selectedModels.set(name, (selectedModels.get(name) ?? 0) + value);
    chats.set(entry.chat, (chats.get(entry.chat) ?? 0) + value);
  }
  const chatRows = list.chats
    .filter((chat) => chats.has(chat.id))
    .map((chat) => {
      const value = chats.get(chat.id) ?? 0;
      const workspace = findWorkspace(chat.folder, workspaces)?.id ?? "";
      folders.set(workspace, (folders.get(workspace) ?? 0) + value);
      return { ...chat, value };
    })
    .sort((a, b) => b.value - a.value);
  const ranked = [...models].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  const groups = ranked.slice(0, 3).map((name) => [name]);
  if (ranked.length > 3) groups.push(ranked.slice(3));
  const values = (map: Map<string, number>) =>
    groups.map((group) => group.reduce((sum, name) => sum + (map.get(name) ?? 0), 0));
  const bars = [...buckets].map(([day, bucket], i) => {
    const parts = values(bucket);
    const last = days[Math.min(i * 7 + 6, days.length - 1)];
    return {
      day,
      label: days.length === 90 ? `${usageLabel(day)} – ${usageLabel(last)}` : usageLabel(day),
      parts,
      total: parts.reduce((a, b) => a + b, 0),
    };
  });
  const legend = values(selectedModels).map((value, i) => ({
    name: i === 3 ? "Other" : groups[i][0],
    value,
  }));
  return { cost, tokens, missingCost, bars, legend, folders, chatRows };
}
