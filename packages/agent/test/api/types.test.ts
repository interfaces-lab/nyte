import { expect, test } from "vitest";
import {
  calculateUsageCost,
  resolveThinkingEffort,
  supportedThinkingLevels,
} from "../../src/api/types.ts";

test("only explicitly mapped high levels are offered and requested levels stay within that list", () => {
  const model = {
    reasoning: true,
    thinkingLevelMap: { off: "none", minimal: null, medium: null, xhigh: "extended" },
  };
  expect(supportedThinkingLevels(model)).toEqual(["off", "low", "high", "xhigh"]);
  expect(resolveThinkingEffort(model, undefined)).toBe("none");
  expect(resolveThinkingEffort(model, "medium")).toBe("high");
  expect(resolveThinkingEffort(model, "persistent")).toBe("extended");
  expect(resolveThinkingEffort({ ...model, reasoning: false }, "high")).toBeUndefined();
});

test("cached tokens count toward the input tier and ties use the first price", () => {
  const base = { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1 };
  const tiers = [
    { ...base, inputTokensAbove: 20, input: 5 },
    { ...base, inputTokensAbove: 10, input: 3 },
    { ...base, inputTokensAbove: 20, input: 7 },
  ];
  const model = { cost: { ...base, tiers }, serviceTiers: { fast: 2 } };
  const tokens = { input: 10, output: 1, cacheRead: 10, cacheWrite: 0 };
  expect(calculateUsageCost(model, tokens).cost).toBe(33 / 1_000_000);
  expect(calculateUsageCost(model, { ...tokens, cacheWrite: 1 }, "fast").cost).toBe(
    108 / 1_000_000,
  );
  expect(calculateUsageCost(model, { ...tokens, cacheRead: 0 }).cost).toBe(12 / 1_000_000);
});
