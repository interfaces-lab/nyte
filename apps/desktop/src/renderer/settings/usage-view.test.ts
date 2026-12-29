import { expect, test } from "vitest";
import { deriveUsage } from "./usage-view.ts";
import type { UsageDerived } from "./usage-view.ts";

const DAY = "2026-01-01";

function derive(spent: readonly (readonly [model: string, cost: number])[]): UsageDerived {
  return deriveUsage({
    report: {
      entries: spent.map(([model, cost]) => ({
        day: DAY,
        subject: { kind: "model", provider: "acme", model },
        sessionId: "chat",
        workspacePath: null,
        totals: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          tokens: 2,
          cost,
        },
      })),
      sessions: [],
      earliestDay: DAY,
      previous: undefined,
      readAt: 0,
    },
    window: { sinceDay: DAY, untilDay: DAY },
    grain: "day",
    measure: "cost",
    modelsView: undefined,
  });
}

test("a chart of five models or fewer has no Other, however their costs round", () => {
  const usage = derive([
    ["a", 0.1],
    ["b", 0.1],
    ["a", 0.4],
  ]);

  expect(usage.series.map((series) => series.label)).toEqual(["a", "b"]);
  expect(usage.buckets[0]?.values).toHaveLength(2);
});

test("the cache saves the difference in list price, and a mode costs what its model does", () => {
  const used = { input: 1e6, output: 0, cacheRead: 2e6, cacheWrite: 0, tokens: 3e6, cost: 9 };
  const usage = deriveUsage({
    report: {
      entries: ["opus-fast", "unlisted"].map((model) => ({
        day: DAY,
        subject: { kind: "model", provider: "acme", model },
        sessionId: "chat",
        workspacePath: null,
        totals: used,
      })),
      sessions: [],
      earliestDay: DAY,
      previous: undefined,
      readAt: 0,
    },
    window: { sinceDay: DAY, untilDay: DAY },
    grain: "day",
    measure: "cost",
    modelsView: {
      connected: true,
      default: {},
      disabled: [],
      listings: [],
      providers: [
        {
          id: "acme",
          name: "Acme",
          configured: true,
          sign_in: [],
          accounts: [],
          models: [
            {
              id: "opus",
              name: "Opus",
              modes: ["fast"],
              cost: { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25 },
            },
          ],
        },
      ],
    },
  });

  expect(usage.models.map((model) => model.cache.saved)).toEqual([9, 0]);
  expect(usage.cacheSavings).toBe(9);
  expect(usage.totals.cacheRead).toBe(4e6);
  expect(used.cacheRead).toBe(2e6);
});

test("Other is what the models past the fifth cost", () => {
  const usage = derive(
    ["a", "b", "c", "d", "e", "f", "g"].map((model, index) => [model, 7 - index] as const),
  );

  expect(usage.series.at(-1)).toEqual({ key: "other", label: "Other", rank: undefined });
  expect(usage.buckets[0]?.values).toEqual([7, 6, 5, 4, 3, 3]);
});
