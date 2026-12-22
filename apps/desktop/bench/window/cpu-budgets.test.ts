import { expect, test } from "vitest";
import { checkUnseenCpu } from "./cpu-budgets.ts";
import type { HiddenMode } from "./bench-driver.ts";

function run(mode: HiddenMode, renderer: number, throttling = true) {
  return { mode, throttling, cpuPercent: { renderer, gpu: 0, browser: 1 } };
}

test("a window out of sight that rests stays within its share of the visible window's CPU", () => {
  expect(checkUnseenCpu([run("visible", 13.2), run("covered", 1.6), run("hidden", 1.4)])).toEqual(
    [],
  );
});

test("a window out of sight that keeps rendering breaches, naming the mode and both numbers", () => {
  expect(checkUnseenCpu([run("visible", 14.1), run("covered", 3.5), run("hidden", 1.4)])).toEqual([
    "renderer CPU while streaming into a covered window: measured 3.5%, budget 2.5% (18% of the visible window's 14.1%)",
  ]);
});

test("unthrottled runs, and runs without a visible one to compare with, have no budget", () => {
  expect(checkUnseenCpu([run("visible", 14.1), run("hidden", 13, false)])).toEqual([]);
  expect(checkUnseenCpu([run("hidden", 13)])).toEqual([]);
});
