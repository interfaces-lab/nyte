import type { StoreThinking } from "@nyte-ai/sdk/server";

/** Nyte's thinking levels, from none to the most. */
export const THINKING_LEVELS: readonly StoreThinking[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

/** Reads an agent's name for a thinking level, such as `none` or `High`. */
export function parseThinkingLevel(value: unknown): StoreThinking | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();

  if (normalized === "none") return "off";

  return THINKING_LEVELS.find((level) => level === normalized);
}

/**
 * Picks the level a model runs at: the requested one when the model offers it, otherwise the
 * nearest one above it, otherwise the highest it offers. A model that can't turn thinking off
 * gets no level for `off`, and keeps thinking as it does by default.
 */
export function pickThinking(
  requested: StoreThinking | undefined,
  offered: readonly StoreThinking[] | undefined,
): StoreThinking | undefined {
  if (requested === undefined || offered === undefined) return undefined;
  if (offered.includes(requested)) return requested;
  if (requested === "off") return undefined;
  const rank = THINKING_LEVELS.indexOf(requested);
  const sorted = offered.toSorted(
    (left, right) => THINKING_LEVELS.indexOf(left) - THINKING_LEVELS.indexOf(right),
  );

  return sorted.find((level) => THINKING_LEVELS.indexOf(level) > rank) ?? sorted.at(-1);
}
