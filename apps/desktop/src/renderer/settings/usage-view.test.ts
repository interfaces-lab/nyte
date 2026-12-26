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
          cacheSavings: 0,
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
    prices: new Map(),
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

test("Other is what the models past the fifth cost", () => {
  const usage = derive(
    ["a", "b", "c", "d", "e", "f", "g"].map((model, index) => [model, 7 - index] as const),
  );

  expect(usage.series.at(-1)).toEqual({ key: "other", label: "Other", rank: undefined });
  expect(usage.buckets[0]?.values).toEqual([7, 6, 5, 4, 3, 3]);
});
