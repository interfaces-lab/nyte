import type { StoreThinking } from "@nyte-ai/sdk/server";

export const THINKING_LEVELS: readonly StoreThinking[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "persistent",
];

export function parseThinkingLevel(value: unknown): StoreThinking | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();

  if (normalized === "none") return "off";

  return THINKING_LEVELS.find((level) => level === normalized);
}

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
