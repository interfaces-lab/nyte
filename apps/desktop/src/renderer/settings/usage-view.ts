import type { IconName } from "@nyte-ai/ui/icon";
import type { ModelsCost, ModelsView } from "@nyte-ai/sdk/server";
import { findModel, formatTokens } from "@nyte-ai/sdk/view";
import { formatUsd, groupDigits } from "../lib/usage-format.ts";

export interface UsageWindow {
  readonly sinceDay: string | null;
  readonly untilDay: string;
}

export interface UsageTotals {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly tokens: number;
  readonly cost: number;
}

export interface UsageSnapshot {
  readonly entries: readonly {
    readonly day: string;
    readonly subject: { readonly kind: "model"; readonly provider: string; readonly model: string };
    readonly sessionId: string;
    readonly workspacePath: string | null;
    readonly totals: UsageTotals;
  }[];
  readonly sessions: readonly {
    readonly sessionId: string;
    readonly name: string;
    readonly workspacePath: string | null;
  }[];
  readonly earliestDay: string | undefined;
  readonly previous: { readonly cost: number; readonly tokens: number } | undefined;
  readonly readAt: number;
}

export const USAGE_RANGES = ["7d", "30d", "90d", "all"] as const;

export type UsageRange = (typeof USAGE_RANGES)[number];

export const USAGE_RANGE_LABELS: Readonly<Record<UsageRange, string>> = {
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
  all: "All time",
};

export type UsageGrain = "day" | "week";

export type UsageMeasure = "cost" | "tokens";

interface CacheUse {
  readonly ratio: number | undefined;
  readonly cached: number;
  readonly uncached: number;
  readonly saved: number;
  readonly low: boolean;
}

export interface ModelUsage {
  readonly key: string;
  readonly model: string;
  readonly vendor: string;
  readonly via: string | undefined;
  readonly icon: IconName;
  readonly totals: UsageTotals;
  readonly amount: number;
  readonly share: number;
  readonly chats: number;
  readonly series: readonly number[];
  readonly perChat: { readonly cost: number; readonly tokens: number };
  readonly rate: number | undefined;
  readonly list: ModelsCost | undefined;
  readonly cache: CacheUse;
}

export interface UsageSeries {
  readonly key: string;
  readonly label: string;
  readonly rank: number | undefined;
}

export interface UsageBucket {
  readonly key: string;
  readonly label: string;
  readonly tick: string | undefined;
  readonly partial: boolean;
  readonly total: number;
  readonly values: readonly number[];
}

export interface ShareRow {
  readonly key: string;
  readonly label: string;
  readonly meta: string;
  readonly icon: IconName | undefined;
  readonly share: number;
  readonly value: string;
  readonly absent: boolean;
}

export interface UsageDerived {
  readonly measure: UsageMeasure;
  readonly priced: boolean;
  readonly grain: UsageGrain;
  readonly from: string;
  readonly to: string;
  readonly totals: UsageTotals;
  readonly cacheSavings: number;
  readonly amount: number;
  readonly chats: number;
  readonly change: number | undefined;
  readonly models: readonly ModelUsage[];
  readonly series: readonly UsageSeries[];
  readonly buckets: readonly UsageBucket[];
  readonly average: number;
  readonly folders: readonly ShareRow[];
  readonly chatRows: readonly ShareRow[];
}

type RunningTotals = { -readonly [Key in keyof UsageTotals]: UsageTotals[Key] };

function noTotals(): RunningTotals {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 0, cost: 0 };
}

function addTo(sum: RunningTotals, more: UsageTotals): void {
  sum.input += more.input;
  sum.output += more.output;
  sum.cacheRead += more.cacheRead;
  sum.cacheWrite += more.cacheWrite;
  sum.tokens += more.tokens;
  sum.cost += more.cost;
}

export function promptTokens(
  tokens: Pick<UsageTotals, "input" | "cacheRead" | "cacheWrite">,
): number {
  return tokens.input + tokens.cacheRead + tokens.cacheWrite;
}

function plural(count: number, noun: string): string {
  return `${groupDigits(String(Math.round(count)))} ${noun}${count === 1 ? "" : "s"}`;
}

function localDay(at: number): string {
  const date = new Date(at);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${String(date.getFullYear())}-${month}-${day}`;
}

function dayStart(day: string): number {
  return new Date(
    Number(day.slice(0, 4)),
    Number(day.slice(5, 7)) - 1,
    Number(day.slice(8, 10)),
  ).getTime();
}

export function shiftDay(day: string, delta: number): string {
  const date = new Date(dayStart(day));
  date.setDate(date.getDate() + delta);

  return localDay(date.getTime());
}

export function dayLabel(day: string): string {
  return new Date(dayStart(day)).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function weekdayLabel(day: string): string {
  return new Date(dayStart(day)).toLocaleDateString(undefined, { weekday: "short" });
}

function monthLabel(day: string): string {
  return new Date(dayStart(day)).toLocaleDateString(undefined, { month: "short" });
}

export function timeLabel(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function windowLabel(window: UsageWindow): string {
  return window.sinceDay === null
    ? "all time"
    : `the last ${plural(daysBetween(window.sinceDay, window.untilDay), "day")}`;
}

export function priorLabel(window: UsageWindow): string {
  return window.sinceDay === null
    ? "the prior period"
    : `the prior ${plural(daysBetween(window.sinceDay, window.untilDay), "day")}`;
}

export function usageWindow(range: UsageRange, now: number): UsageWindow {
  const untilDay = localDay(now);

  return {
    sinceDay: range === "all" ? null : shiftDay(untilDay, 1 - Number.parseInt(range, 10)),
    untilDay,
  };
}

function daySpan(from: string, to: string): readonly string[] {
  const days: string[] = [];

  for (let day = from; day <= to; day = shiftDay(day, 1)) days.push(day);

  return days;
}

export function daysBetween(from: string, to: string): number {
  let span = 1;

  for (let day = from; day < to; day = shiftDay(day, 1)) span += 1;

  return span;
}

export function defaultGrain(window: UsageWindow, earliestDay: string | undefined): UsageGrain {
  const from = window.sinceDay ?? earliestDay ?? window.untilDay;

  return daysBetween(from, window.untilDay) > 120 ? "week" : "day";
}

function folderLabel(path: string | null): string {
  if (path === null) return "Home";
  const segments = path.split("/").filter((segment) => segment !== "");

  return segments.at(-1) ?? path;
}

function folderParent(path: string | null): string | undefined {
  if (path === null) return undefined;
  const segments = path.split("/").filter((segment) => segment !== "");

  return segments.at(-2);
}

export function deriveUsage({
  report,
  window,
  grain,
  measure: wanted,
  modelsView,
}: {
  readonly report: UsageSnapshot;
  readonly window: UsageWindow;
  readonly grain: UsageGrain;
  readonly measure: UsageMeasure;
  readonly modelsView: ModelsView | undefined;
}): UsageDerived {
  const to = window.untilDay;
  const from = window.sinceDay ?? report.earliestDay ?? to;
  const days = daySpan(from, to);
  const offset = grain === "week" ? (new Date(dayStart(from)).getDay() + 6) % 7 : 0;

  const bucketOfIndex = (index: number): number =>
    grain === "day" ? index : Math.floor((index + offset) / 7);

  const bucketCount = bucketOfIndex(days.length - 1) + 1;
  const dayIndex = new Map(days.map((day, index) => [day, index]));
  const totals = noTotals();

  for (const entry of report.entries) addTo(totals, entry.totals);
  const priced = totals.cost > 0;
  const measure: UsageMeasure = priced ? wanted : "tokens";
  const pick = (value: UsageTotals): number => (measure === "cost" ? value.cost : value.tokens);
  const amount = pick(totals);

  const perModel = new Map<
    string,
    {
      provider: string;
      model: string;
      totals: RunningTotals;
      chats: Set<string>;
      series: number[];
    }
  >();

  const whole = Array.from({ length: bucketCount }, () => 0);

  for (const entry of report.entries) {
    const index = dayIndex.get(entry.day);

    if (index === undefined) continue;
    const bucket = bucketOfIndex(index);
    const value = pick(entry.totals);
    whole[bucket] = (whole[bucket] ?? 0) + value;

    if (entry.subject.kind !== "model") continue;
    const key = `${entry.subject.provider}/${entry.subject.model}`;

    const model = perModel.get(key) ?? {
      provider: entry.subject.provider,
      model: entry.subject.model,
      totals: noTotals(),
      chats: new Set<string>(),
      series: Array.from({ length: bucketCount }, () => 0),
    };

    addTo(model.totals, entry.totals);
    model.chats.add(entry.sessionId);
    model.series[bucket] = (model.series[bucket] ?? 0) + value;
    perModel.set(key, model);
  }

  const models = [...perModel]
    .map(([key, model]): ModelUsage => {
      const vendor = findVendor(model.model, model.provider);
      const provider = providerName(model.provider);
      const prompt = promptTokens(model.totals);
      const ratio = prompt === 0 ? undefined : model.totals.cacheRead / prompt;
      const chats = Math.max(model.chats.size, 1);
      const list = findModel(modelsView, { provider: model.provider, id: model.model })?.model.cost;

      return {
        key,
        model: model.model,
        vendor: vendor.name,
        via: vendor.name === provider ? undefined : provider,
        icon: vendor.icon,
        totals: model.totals,
        amount: pick(model.totals),
        share: amount === 0 ? 0 : pick(model.totals) / amount,
        chats: model.chats.size,
        series: model.series,
        perChat: { cost: model.totals.cost / chats, tokens: model.totals.tokens / chats },
        rate:
          model.totals.cost === 0 || model.totals.tokens === 0
            ? undefined
            : (model.totals.cost / model.totals.tokens) * 1_000_000,
        list,
        cache: {
          ratio,
          cached: model.totals.cacheRead,
          uncached: prompt - model.totals.cacheRead,
          saved:
            list === undefined
              ? 0
              : (model.totals.cacheRead * Math.max(list.input - list.cache_read, 0)) / 1e6,
          low: ratio !== undefined && ratio < 0.5 && model.totals.cost > 0,
        },
      };
    })
    .toSorted((left, right) => right.amount - left.amount);

  const top = models.slice(0, 5);
  const folded = models.slice(5);

  const series: UsageSeries[] = [
    ...top.map((model, rank) => ({ key: model.key, label: model.model, rank })),
    ...(folded.length > 0 ? [{ key: "other", label: "Other", rank: undefined }] : []),
  ];

  const buckets = Array.from({ length: bucketCount }, (_slot, bucket): UsageBucket => {
    const inBucket = days.filter((_day, index) => bucketOfIndex(index) === bucket);
    const first = inBucket[0] ?? from;
    const last = inBucket.at(-1) ?? first;
    const values = top.map((model) => model.series[bucket] ?? 0);
    const total = whole[bucket] ?? 0;
    const rest = folded.reduce((sum, model) => sum + (model.series[bucket] ?? 0), 0);

    const previousFirst =
      bucket === 0 ? undefined : days.find((_day, index) => bucketOfIndex(index) === bucket - 1);

    return {
      key: first,
      label:
        grain === "day"
          ? `${weekdayLabel(first)}, ${dayLabel(first)}`
          : first === last
            ? dayLabel(first)
            : `${dayLabel(first)} – ${dayLabel(last)}`,
      tick: tickFor(first, previousFirst, grain, days.length),
      partial: last === to,
      total,
      values: folded.length > 0 ? [...values, rest] : values,
    };
  });

  const firstUsed = buckets.findIndex((bucket) => bucket.total > 0);

  const counted = buckets.filter(
    (bucket, index) => !bucket.partial && firstUsed !== -1 && index >= firstUsed,
  );

  const previous =
    report.previous === undefined
      ? undefined
      : measure === "cost"
        ? report.previous.cost
        : report.previous.tokens;

  return {
    measure,
    priced,
    grain,
    from,
    to,
    totals,
    cacheSavings: models.reduce((sum, model) => sum + model.cache.saved, 0),
    amount,
    chats: new Set(report.entries.map((entry) => entry.sessionId)).size,
    change: previous === undefined || previous === 0 ? undefined : (amount - previous) / previous,
    models,
    series,
    buckets,
    average:
      counted.length === 0
        ? 0
        : counted.reduce((sum, bucket) => sum + bucket.total, 0) / counted.length,
    ...deriveShares(report, measure, amount),
  };
}

function tickFor(
  first: string,
  previous: string | undefined,
  grain: UsageGrain,
  span: number,
): string | undefined {
  if (grain === "week") {
    return previous === undefined || previous.slice(0, 7) !== first.slice(0, 7)
      ? monthLabel(first)
      : undefined;
  }

  if (span <= 10) return weekdayLabel(first);

  if (span <= 45) return new Date(dayStart(first)).getDay() === 1 ? dayLabel(first) : undefined;

  return first.endsWith("-01") ? monthLabel(first) : undefined;
}

function deriveShares(
  report: UsageSnapshot,
  measure: UsageMeasure,
  amount: number,
): Pick<UsageDerived, "folders" | "chatRows"> {
  const perFolder = new Map<
    string,
    { path: string | null; totals: RunningTotals; chats: Set<string> }
  >();

  const perChat = new Map<string, RunningTotals>();

  for (const entry of report.entries) {
    const key = entry.workspacePath ?? "";

    const folder = perFolder.get(key) ?? {
      path: entry.workspacePath,
      totals: noTotals(),
      chats: new Set<string>(),
    };

    addTo(folder.totals, entry.totals);
    folder.chats.add(entry.sessionId);
    perFolder.set(key, folder);

    const chat = perChat.get(entry.sessionId) ?? noTotals();

    addTo(chat, entry.totals);
    perChat.set(entry.sessionId, chat);
  }

  const leaves = new Map<string, number>();

  for (const folder of perFolder.values()) {
    const leaf = folderLabel(folder.path);
    leaves.set(leaf, (leaves.get(leaf) ?? 0) + 1);
  }

  const row = (
    key: string,
    label: string,
    meta: string,
    totals: UsageTotals,
    icon: IconName | undefined,
  ): ShareRow => ({
    key,
    label,
    meta,
    icon,
    share: amount === 0 ? 0 : (measure === "cost" ? totals.cost : totals.tokens) / amount,
    ...shareValue(totals, measure),
  });

  const ranked = (rows: readonly ShareRow[]) =>
    rows.toSorted((left, right) => right.share - left.share);

  return {
    folders: ranked(
      [...perFolder].map(([key, folder]) => {
        const leaf = folderLabel(folder.path);
        const parent = (leaves.get(leaf) ?? 0) > 1 ? folderParent(folder.path) : undefined;

        return row(
          key,
          parent === undefined ? leaf : `${leaf} in ${parent}`,
          `${plural(folder.chats.size, "chat")} · ${formatTokens(folder.totals.tokens)} tokens`,
          folder.totals,
          folder.path === null ? "laptop" : "folder",
        );
      }),
    ),
    chatRows: ranked(
      report.sessions.flatMap((session) => {
        const totals = perChat.get(session.sessionId);
        const name = session.name?.trim();

        return totals === undefined
          ? []
          : [
              row(
                session.sessionId,
                name === undefined || name === "" ? "Untitled chat" : name,
                `${folderLabel(session.workspacePath)} · ${formatTokens(totals.tokens)} tokens`,
                totals,
                undefined,
              ),
            ];
      }),
    ),
  };
}

function shareValue(
  totals: Pick<UsageTotals, "cost" | "tokens">,
  measure: UsageMeasure,
): Pick<ShareRow, "value" | "absent"> {
  if (measure === "tokens") {
    return { value: `${formatTokens(totals.tokens)} tokens`, absent: false };
  }

  return totals.cost === 0
    ? { value: "No price", absent: true }
    : { value: formatUsd(totals.cost), absent: false };
}

export function describeEmptyRange(report: UsageSnapshot, window: UsageWindow) {
  const earliest = report.earliestDay;

  if (earliest === undefined) {
    return {
      title: "No usage yet",
      body: "Start a chat to see usage here.",
      offerAllTime: false,
    };
  }

  return {
    title: `Nothing in ${windowLabel(window)}`,
    body: `Earliest recorded usage: ${dayLabel(earliest)}.`,
    offerAllTime: window.sinceDay !== null,
  };
}

const VENDORS: readonly {
  readonly prefix: RegExp;
  readonly name: string;
  readonly icon: IconName;
}[] = [
  { prefix: /^claude/u, name: "Anthropic", icon: "model-anthropic" },
  { prefix: /^(gpt|o\d|codex)/u, name: "OpenAI", icon: "model-openai" },
  { prefix: /^gemini/u, name: "Google", icon: "model-gemini" },
  { prefix: /^kimi/u, name: "Moonshot", icon: "model-kimi" },
  { prefix: /^glm/u, name: "Zhipu", icon: "model-zai" },
  { prefix: /^deepseek/u, name: "DeepSeek", icon: "model-deepseek" },
  { prefix: /^minimax/u, name: "MiniMax", icon: "model-minimax" },
  { prefix: /^qwen/u, name: "Alibaba", icon: "model-qwen" },
  { prefix: /^(devstral|mistral|codestral)/u, name: "Mistral", icon: "model-mistral" },
  { prefix: /^grok/u, name: "xAI", icon: "grok" },
];

const PROVIDER_NAMES = new Map([
  ["anthropic", "Anthropic"],
  ["openai", "OpenAI"],
  ["openai-codex", "ChatGPT"],
  ["opencode", "OpenCode"],
  ["opencode-go", "OpenCode"],
  ["openrouter", "OpenRouter"],
  ["github-copilot", "Copilot"],
  ["vercel-ai-gateway", "Vercel"],
]);

function providerName(provider: string): string {
  return PROVIDER_NAMES.get(provider) ?? provider;
}

function findVendor(
  model: string,
  provider: string,
): { readonly name: string; readonly icon: IconName } {
  const id = model.split("/").at(-1) ?? model;

  return (
    VENDORS.find((vendor) => vendor.prefix.test(id)) ?? {
      name: providerName(provider),
      icon: "model-generic",
    }
  );
}
