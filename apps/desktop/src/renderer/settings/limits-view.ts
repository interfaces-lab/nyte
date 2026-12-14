import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { formatResetsIn } from "@nyte-ai/sdk/view";

export interface LimitMeter {
  readonly key: string;
  readonly label: string;
  readonly used: number;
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
}

/** A provider's plan limits as `models.watch` reports them; null when it reported none. */
export function deriveAccount(provider: ModelsProvider, now: number): AccountLimits | null {
  const limits = provider.limits;

  if (limits === undefined) return null;
  const base = {
    key: provider.id,
    provider: provider.id,
    name: provider.name,
    account: limits.plan ?? provider.accounts.find((account) => account.active === true)?.label,
  };

  const meters = limits.windows.map((window) => ({
    key: window.id,
    label: window.label,
    used: Math.round(window.used_percent),
    resetsIn: window.resets_at === undefined ? "" : formatResetsIn(window.resets_at, now),
    resetsAt:
      window.resets_at === undefined
        ? "Reset time unknown"
        : `Resets ${new Date(window.resets_at).toLocaleString(undefined, {
            weekday: "short",
            hour: "numeric",
            minute: "2-digit",
          })}`,
  }));

  return {
    ...base,
    meters,
    message: meters.length === 0 ? "No limits reported." : undefined,
  };
}
