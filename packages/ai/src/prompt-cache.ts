import type { CacheRetention, Model, ProviderEnv } from "./types.ts";
import { getProviderEnvValue } from "./utils/provider-env.ts";

export function resolveCacheRetention(
  retention?: CacheRetention,
  env?: ProviderEnv,
): CacheRetention {
  if (retention !== undefined) return retention;

  return getProviderEnvValue("NYTE_CACHE_RETENTION", env) === "short" ? "short" : "long";
}

/** How long a model's prompt cache lives after a read or write at `retention`, when models.dev says. */
export function promptCacheMinimumTtlMs(
  model: Pick<Model, "promptCache">,
  retention: CacheRetention,
): number | undefined {
  if (retention === "none") return undefined;
  const seconds = model.promptCache?.[retention];

  return seconds === undefined ? undefined : seconds * 1000;
}
