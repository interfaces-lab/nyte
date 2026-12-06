import type { ResponseCreateParamsStreaming } from "openai/resources/responses/responses.js";
import type { Model, Usage } from "./types.ts";

function fastTier(model: Pick<Model, "api">): string {
  return model.api === "anthropic-messages" ? "fast" : "priority";
}

/** Scales `usage.cost` by the price factor models.dev gives the service tier the request ran on. */
export function applyServiceTierPricing(
  usage: Usage,
  serviceTier: ResponseCreateParamsStreaming["service_tier"] | "fast" | undefined,
  model: Pick<Model, "serviceTiers">,
): void {
  const tiers = model.serviceTiers ?? {};
  const multiplier =
    serviceTier === undefined || serviceTier === null
      ? 1
      : (tiers[serviceTier] ?? (serviceTier === "fast" ? tiers.priority : undefined) ?? 1);

  if (multiplier === 1) return;

  usage.cost.input *= multiplier;
  usage.cost.output *= multiplier;
  usage.cost.cacheRead *= multiplier;
  usage.cost.cacheWrite *= multiplier;
  usage.cost.total =
    usage.cost.input + usage.cost.output + usage.cost.cacheRead + usage.cost.cacheWrite;
}

/** How much more fast mode costs, or undefined when models.dev doesn't say. */
export function getFastModeCostMultiplier(
  model: Pick<Model, "api" | "serviceTiers">,
): number | undefined {
  return model.serviceTiers?.[fastTier(model)];
}
