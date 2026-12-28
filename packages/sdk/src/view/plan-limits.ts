import type { ModelsLimits, ModelsProvider, ModelsWindow } from "../server/client.ts";
import { formatResetsIn } from "./resets.ts";

export interface LimitMeter {
  readonly key: string;
  readonly label: string;
  readonly used: number;
  readonly elapsed: number | undefined;
  readonly resetsIn: string;
  readonly resetsAt: string;
}

export interface AccountLimits {
  readonly key: string;
  readonly provider: string;
  readonly name: string;
  readonly account: string | undefined;
  readonly meters: readonly LimitMeter[];
  readonly message: string | undefined;
  readonly readAt: number;
}

interface Reading {
  readonly provider: ModelsProvider;
  readonly limits: ModelsLimits;
}

/** One entry per plan: providers that read the same plan, such as Claude Code and Anthropic signed in to one account, share it. */
export function planAccounts(
  providers: readonly ModelsProvider[],
  now: number,
): readonly AccountLimits[] {
  const groups: [Reading, ...Reading[]][] = [];

  for (const provider of providers) {
    if (provider.limits === undefined) continue;
    const reading = { provider, limits: provider.limits };
    const group = groups.find((members) => members.some((member) => samePlan(member, reading)));

    if (group === undefined) groups.push([reading]);
    else group.push(reading);
  }

  return groups.map((members) => mergeReadings(members, now));
}

const SAME_RESET_MS = 2 * 60_000;

function samePlan(left: Reading, right: Reading): boolean {
  let matched = 0;

  for (const window of left.limits.windows) {
    const other = right.limits.windows.find((candidate) => candidate.id === window.id);

    if (other?.resets_at === undefined || window.resets_at === undefined) continue;
    if (Math.abs(window.resets_at - other.resets_at) > SAME_RESET_MS) return false;
    matched += 1;
  }

  return matched > 0;
}

function mergeReadings(members: readonly [Reading, ...Reading[]], now: number): AccountLimits {
  const [first, ...rest] = members;
  const freshest = rest.reduce(
    (best, member) => (member.limits.observed_at > best.limits.observed_at ? member : best),
    first,
  );

  const byAge = [freshest, ...members.filter((member) => member !== freshest)];
  const windows = byAge
    .flatMap((member) => member.limits.windows)
    .filter((window, index, all) => all.findIndex((other) => other.id === window.id) === index);

  const meters = windows.map((window) => toMeter(window, now));

  return {
    key: members.map((member) => member.provider.id).join(" "),
    provider: first.provider.id,
    name: [...new Set(members.map((member) => member.provider.name))].join(", "),
    account:
      byAge.find((member) => member.limits.plan !== undefined)?.limits.plan ??
      byAge.flatMap((member) => member.provider.accounts).find((account) => account.active === true)
        ?.label,
    meters,
    message: meters.length === 0 ? "No limits reported." : undefined,
    readAt: freshest.limits.observed_at,
  };
}

function toMeter(window: ModelsWindow, now: number): LimitMeter {
  const resetsAt = window.resets_at;
  const length = window.window_minutes === undefined ? undefined : window.window_minutes * 60_000;

  return {
    key: window.id,
    label: window.label,
    used: Math.round(window.used_percent),
    elapsed:
      resetsAt === undefined || length === undefined
        ? undefined
        : Math.min(Math.max(1 - (resetsAt - now) / length, 0), 1) * 100,
    resetsIn: resetsAt === undefined ? "" : formatResetsIn(resetsAt, now),
    resetsAt:
      resetsAt === undefined
        ? "Reset time unknown"
        : `Resets ${new Date(resetsAt).toLocaleString(undefined, {
            weekday: "short",
            hour: "numeric",
            minute: "2-digit",
          })}`,
  };
}
