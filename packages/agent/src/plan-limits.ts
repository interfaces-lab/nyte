import type { ModelsLimits, ModelsWindow } from "@nyte-ai/sdk/server";
import { num, record, records, str } from "./read.ts";
import type { Json } from "./read.ts";

const FIVE_HOURS_MINUTES = 5 * 60;
const WEEK_MINUTES = 7 * 24 * 60;

function parseResetTimestamp(value: unknown): number | undefined {
  if (typeof value === "number") return value < 1_000_000_000_000 ? value * 1000 : value;
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

function formatDurationLabel(minutes: number): string {
  if (minutes === WEEK_MINUTES) return "Weekly";
  if (minutes % (24 * 60) === 0) return `${minutes / (24 * 60)}-day`;
  if (minutes % 60 === 0) return `${minutes / 60}-hour`;
  return `${Math.round(minutes)}-minute`;
}

/** The plan's windows, as claude.ai's usage endpoint and Claude Code tell them. */
export function readClaudeLimits(usage: Json): ModelsLimits | undefined {
  const windows: ModelsWindow[] = [];
  for (const [id, label, minutes] of [
    ["five_hour", "5-hour", FIVE_HOURS_MINUTES],
    ["seven_day", "Weekly", WEEK_MINUTES],
    ["seven_day_sonnet", "Sonnet weekly", WEEK_MINUTES],
    ["seven_day_opus", "Opus weekly", WEEK_MINUTES],
  ] as const) {
    const window = record(usage[id]);
    const used = num(window?.["utilization"]);
    if (used !== undefined) {
      windows.push({
        id,
        label,
        used_percent: used,
        resets_at: parseResetTimestamp(window?.["resets_at"]),
        window_minutes: minutes,
      });
    }
  }
  const perModel = [
    ...records(usage["limits"])
      .filter((entry) => entry["kind"] === "weekly_scoped")
      .map((entry) => ({
        name: record(record(entry["scope"])?.["model"])?.["display_name"],
        used: entry["percent"],
        resets: entry["resets_at"],
      })),
    ...records(usage["model_scoped"]).map((entry) => ({
      name: entry["display_name"],
      used: entry["utilization"],
      resets: entry["resets_at"],
    })),
  ];
  for (const entry of perModel) {
    const name = str(entry.name)?.trim();
    const used = num(entry.used);
    const label = `${name} weekly`;
    if (!name || used === undefined || windows.some((window) => window.label === label)) continue;
    windows.push({
      id: `seven_day_${name}`,
      label,
      used_percent: used,
      resets_at: parseResetTimestamp(entry.resets),
      window_minutes: WEEK_MINUTES,
    });
  }
  return windows.length === 0 ? undefined : { windows, observed_at: Date.now() };
}

/** The plan's windows, as ChatGPT's usage endpoint tells them. */
export function readChatgptLimits(usage: Json): ModelsLimits | undefined {
  const rateLimit = record(usage["rate_limit"]);
  const windows: ModelsWindow[] = [];
  for (const [fallback, key] of [
    ["primary", "primary_window"],
    ["secondary", "secondary_window"],
  ] as const) {
    const window = record(rateLimit?.[key]);
    const used = num(window?.["used_percent"]);
    const seconds = num(window?.["limit_window_seconds"]);
    const minutes = seconds === undefined ? undefined : seconds / 60;
    if (used === undefined) continue;
    windows.push({
      id:
        minutes === FIVE_HOURS_MINUTES
          ? "five_hour"
          : minutes === WEEK_MINUTES
            ? "seven_day"
            : fallback,
      label:
        minutes === undefined
          ? fallback === "primary"
            ? "Primary"
            : "Secondary"
          : formatDurationLabel(minutes),
      used_percent: used,
      resets_at: parseResetTimestamp(window?.["reset_at"]),
      window_minutes: minutes,
    });
  }
  return windows.length === 0
    ? undefined
    : { plan: str(usage["plan_type"]), windows, observed_at: Date.now() };
}

/** The plan's windows, as Codex's app server tells them. */
export function readCodexLimits(limits: Json): ModelsLimits | undefined {
  const window = (key: string): Json | undefined => {
    const told = record(limits[key]);
    const minutes = num(told?.["windowDurationMins"]);

    return (
      told && {
        used_percent: told["usedPercent"],
        limit_window_seconds: minutes === undefined ? undefined : minutes * 60,
        reset_at: told["resetsAt"],
      }
    );
  };

  return readChatgptLimits({
    plan_type: limits["planType"],
    rate_limit: { primary_window: window("primary"), secondary_window: window("secondary") },
  });
}

/** The plan's windows, as `agy usage --json` tells them: each group of models has its own. */
export function readAntigravityLimits(usage: Json): ModelsLimits {
  const windows: ModelsWindow[] = [];
  for (const group of records(record(record(usage["command"])?.["data"])?.["groups"])) {
    const models = str(group["name"])?.replace(/ models$/iu, "") ?? "";
    for (const [window, label, minutes] of [
      ["5h", "5-hour", FIVE_HOURS_MINUTES],
      ["weekly", "weekly", WEEK_MINUTES],
    ] as const) {
      const bucket = records(group["buckets"]).find((each) => each["window"] === window);
      const id = str(bucket?.["id"]);
      const remaining = num(bucket?.["remaining_fraction"]);
      if (id === undefined || remaining === undefined) continue;
      const resetsAt = parseResetTimestamp(bucket?.["reset_time"]);
      windows.push({
        id,
        label: `${models} ${label}`,
        used_percent: (1 - remaining) * 100,
        resets_at: resetsAt === 0 ? undefined : resetsAt,
        window_minutes: minutes,
      });
    }
  }
  return { windows, observed_at: Date.now() };
}

const GROK_BUILD_WINDOWS = [
  ["totalPercentUsed", "overall", "Overall"],
  ["autoPercentUsed", "cursor_models", "Cursor models"],
  ["apiPercentUsed", "other_models", "Other models"],
] as const;

/** The plan's windows, as Grok Build's dashboard tells them: the share of the billing cycle's allowance used. */
export function readGrokBuildLimits(usage: Json): ModelsLimits | undefined {
  const plan = record(usage["planUsage"]);
  const end = Number(usage["billingCycleEnd"]);
  const start = Number(usage["billingCycleStart"]);
  const resetsAt = end > 0 ? end : undefined;
  const minutes =
    resetsAt !== undefined && start > 0 ? Math.round((end - start) / 60_000) : undefined;
  const windows = GROK_BUILD_WINDOWS.flatMap(([key, id, label]): ModelsWindow[] => {
    const used = num(plan?.[key]);

    return used === undefined
      ? []
      : [
          {
            id,
            label,
            used_percent: Math.min(100, Math.max(0, used)),
            resets_at: resetsAt,
            window_minutes: minutes,
          },
        ];
  });

  return windows.length === 0 ? undefined : { windows, observed_at: Date.now() };
}
