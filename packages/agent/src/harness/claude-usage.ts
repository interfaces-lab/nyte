import type { ModelsLimits, StoreUsage } from "@nyte-ai/sdk/server";
import { addUsage } from "../agents/writer.ts";
import { readClaudeLimits } from "../plan-limits.ts";
import { nonEmpty, num, record, withTimeout } from "../read.ts";
import type { Json } from "../read.ts";

const LIMITS_TIMEOUT_MS = 10_000;

export interface TellsUsage {
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?(options: {
    skipBehaviors?: boolean;
  }): Promise<unknown>;
}

export async function readLimits(run: TellsUsage): Promise<ModelsLimits | undefined> {
  try {
    const usage = record(
      await withTimeout(
        Promise.resolve(
          run.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?.({ skipBehaviors: true }),
        ),
        LIMITS_TIMEOUT_MS,
        "Claude Code didn't tell its usage.",
      ),
    );
    const windows = record(usage?.["rate_limits"]);
    const limits = windows && readClaudeLimits(windows);

    return limits && { ...limits, plan: nonEmpty(usage?.["subscription_type"]) };
  } catch {
    return undefined;
  }
}

export function readUsage(result: Json, cumulativeCostUsd: number | undefined): StoreUsage {
  const usageByModel = record(result["model_usage_since_last_result"]);

  if (usageByModel !== undefined) {
    return Object.values(usageByModel).reduce<StoreUsage>(
      (used, value) => {
        const modelUsage = record(value);

        return addUsage(used, {
          input: num(modelUsage?.["inputTokens"]),
          output: num(modelUsage?.["outputTokens"]),
          cache_read: num(modelUsage?.["cacheReadInputTokens"]),
          cache_write: num(modelUsage?.["cacheCreationInputTokens"]),
          cost: num(modelUsage?.["costUSD"]),
        });
      },
      { input: 0, output: 0, cache_read: 0, cache_write: 0 },
    );
  }

  const usage = record(result["usage"]);
  const totalCostUsd = num(result["total_cost_usd"]);

  return {
    input: num(usage?.["input_tokens"]),
    output: num(usage?.["output_tokens"]),
    cache_read: num(usage?.["cache_read_input_tokens"]),
    cache_write: num(usage?.["cache_creation_input_tokens"]),
    cost:
      totalCostUsd === undefined || cumulativeCostUsd === undefined
        ? undefined
        : Math.max(0, totalCostUsd - cumulativeCostUsd),
  };
}
