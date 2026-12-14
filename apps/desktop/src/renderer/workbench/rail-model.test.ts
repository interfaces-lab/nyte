import { expect, test } from "vitest";
import { chatSpend, spendBreakdown, spendLabel } from "./rail-model.ts";

test("a priced chat's cost row reads in dollars, and its tooltip breaks the tokens down by kind", () => {
  const spend = chatSpend([
    { input: 1200, output: 300, cache_read: 40_000, cache_write: 2000, cost: 0.4 },
    { input: 800, output: 200, cost: 0.02 },
    undefined,
  ]);

  expect(spendLabel(spend)).toBe("$0.42");
  expect(spendBreakdown(spend).split("\n")).toEqual([
    "Estimated at API prices",
    "Input 2.0K · Output 500",
    "Cache read 40K · Write 2.0K",
  ]);
});

test("a chat on a model without prices reads in tokens, with no cache line when nothing was cached", () => {
  const spend = chatSpend([{ input: 9000, output: 3500 }]);

  expect(spendLabel(spend)).toBe("13K tokens");
  expect(spendBreakdown(spend).split("\n")).toEqual(["13K tokens", "Input 9.0K · Output 3.5K"]);
});
