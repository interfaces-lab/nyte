import type { StoreThinking } from "@nyte-ai/sdk/server";

export const THINKING_LEVELS: readonly StoreThinking[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

export function parseThinkingLevel(value: unknown): StoreThinking | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();

  if (normalized === "none") return "off";

  return THINKING_LEVELS.find((level) => level === normalized);
}

export function selectThinkingLevel(
  requested: StoreThinking | undefined,
  supported: readonly StoreThinking[] | undefined,
  mode: "floor" | "nearest",
): StoreThinking | undefined {
  if (requested === undefined || supported === undefined || supported.length === 0) {
    return undefined;
  }

  if (supported.includes(requested)) return requested;

  const requestedRank = THINKING_LEVELS.indexOf(requested);

  if (mode === "floor") {
    const sorted = supported.toSorted(
      (left, right) => THINKING_LEVELS.indexOf(left) - THINKING_LEVELS.indexOf(right),
    );

    return sorted.findLast((level) => THINKING_LEVELS.indexOf(level) <= requestedRank) ?? sorted[0];
  }

  if (requested === "off") return undefined;

  return supported
    .filter((level) => level !== "off")
    .toSorted((left, right) => {
      const leftRank = THINKING_LEVELS.indexOf(left);
      const rightRank = THINKING_LEVELS.indexOf(right);
      const delta = Math.abs(leftRank - requestedRank) - Math.abs(rightRank - requestedRank);

      return delta === 0 ? rightRank - leftRank : delta;
    })[0];
}
