import type { ModelsLimits, ModelsWindow } from "@nyte-ai/sdk/server";
import { ORIGINATOR } from "./oauth/chatgpt.ts";
import { list, number, record, text } from "./read.ts";

const TIMEOUT_MS = 10_000;

const FIVE_HOURS = 5 * 60;

const WEEK = 7 * 24 * 60;

function at(value: unknown): number | undefined {
  if (typeof value === "number") return value < 1_000_000_000_000 ? value * 1000 : value;
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;

  return Number.isFinite(parsed) ? parsed : undefined;
}

async function usage(
  url: string,
  headers: Record<string, string>,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<Readonly<Record<string, unknown>> | undefined> {
  const response = await fetcher(url, {
    headers: { accept: "application/json", ...headers },
    signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
  });

  return response.ok ? record(await response.json()) : undefined;
}

/** How much of a Claude subscription's windows is used, as Claude Code reads it. */
export async function claudeLimits(
  baseUrl: string,
  access: string,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<ModelsLimits | undefined> {
  const origin = baseUrl.replace(/\/+$/u, "").replace(/\/v1$/u, "");
  const read = await usage(
    `${origin}/api/oauth/usage`,
    { authorization: `Bearer ${access}`, "anthropic-beta": "oauth-2025-04-20" },
    fetcher,
    signal,
  );

  if (read === undefined) return undefined;
  const windows: ModelsWindow[] = [];

  for (const [id, label, minutes] of [
    ["five_hour", "5-hour", FIVE_HOURS],
    ["seven_day", "Weekly", WEEK],
    ["seven_day_sonnet", "Sonnet weekly", WEEK],
    ["seven_day_opus", "Opus weekly", WEEK],
  ] as const) {
    const window = record(read[id]);
    const used = number(window?.["utilization"]);

    if (used !== undefined) {
      windows.push({
        id,
        label,
        used_percent: used,
        resets_at: at(window?.["resets_at"]),
        window_minutes: minutes,
      });
    }
  }

  for (const entry of list(read["limits"])) {
    const window = record(entry);
    const name = text(record(record(window?.["scope"])?.["model"])?.["display_name"])?.trim();
    const used = number(window?.["percent"]);

    if (
      window?.["kind"] === "weekly_scoped" &&
      name !== undefined &&
      name !== "" &&
      used !== undefined
    ) {
      windows.push({
        id: `seven_day_${name}`,
        label: `${name} weekly`,
        used_percent: used,
        resets_at: at(window["resets_at"]),
        window_minutes: WEEK,
      });
    }
  }

  return windows.length === 0 ? undefined : { windows, observed_at: Date.now() };
}

function duration(minutes: number): string {
  if (minutes === WEEK) return "Weekly";
  if (minutes % (24 * 60) === 0) return `${minutes / (24 * 60)}-day`;
  if (minutes % 60 === 0) return `${minutes / 60}-hour`;

  return `${Math.round(minutes)}-minute`;
}

/** How much of a ChatGPT subscription's windows is used, as Codex reads it. */
export async function chatgptLimits(
  baseUrl: string,
  access: string,
  account: string | undefined,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<ModelsLimits | undefined> {
  const origin = baseUrl.replace(/\/+$/u, "").replace(/\/codex$/u, "");
  const read = await usage(
    `${origin}/wham/usage`,
    {
      authorization: `Bearer ${access}`,
      "chatgpt-account-id": account ?? "",
      originator: ORIGINATOR,
    },
    fetcher,
    signal,
  );

  if (read === undefined) return undefined;
  const limit = record(read["rate_limit"]);
  const windows: ModelsWindow[] = [];

  for (const [fallback, key] of [
    ["primary", "primary_window"],
    ["secondary", "secondary_window"],
  ] as const) {
    const window = record(limit?.[key]);
    const used = number(window?.["used_percent"]);
    const seconds = number(window?.["limit_window_seconds"]);
    const minutes = seconds === undefined ? undefined : seconds / 60;

    if (used === undefined) continue;
    windows.push({
      id: minutes === FIVE_HOURS ? "five_hour" : minutes === WEEK ? "seven_day" : fallback,
      label:
        minutes === undefined
          ? fallback === "primary"
            ? "Primary"
            : "Secondary"
          : duration(minutes),
      used_percent: used,
      resets_at: at(window?.["reset_at"]),
      window_minutes: minutes,
    });
  }

  return windows.length === 0
    ? undefined
    : { plan: text(read["plan_type"]), windows, observed_at: Date.now() };
}
