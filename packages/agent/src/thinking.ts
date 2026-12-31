import { MODEL_THINKING_LEVELS } from "@nyte-ai/ai/model";
import type { StoreThinking } from "@nyte-ai/sdk/server";

/** Model levels followed by the additional levels offered by external agents. */
export const THINKING_LEVELS: readonly StoreThinking[] = [
  ...MODEL_THINKING_LEVELS,
  "ultra",
  "persistent",
];

/** Reads a level from an agent's configuration. */
export function parseThinkingLevel(value: unknown): StoreThinking | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();

  if (normalized === "none") return "off";

  return THINKING_LEVELS.find((level) => level === normalized);
}

/** Prefers the requested level, then the next higher offer, then the highest available. */
export function pickThinking<Level extends StoreThinking>(
  requested: StoreThinking | undefined,
  offered: readonly Level[] | undefined,
): Level | undefined {
  if (requested === undefined || offered === undefined) return undefined;
  const exact = offered.find((level) => level === requested);
  if (exact !== undefined || requested === "off") return exact;
  const rank = THINKING_LEVELS.indexOf(requested);
  const sorted = offered.toSorted(
    (left, right) => THINKING_LEVELS.indexOf(left) - THINKING_LEVELS.indexOf(right),
  );

  return sorted.find((level) => THINKING_LEVELS.indexOf(level) > rank) ?? sorted.at(-1);
}
