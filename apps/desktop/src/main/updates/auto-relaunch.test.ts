import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { autoRelaunch, RETRY_MS, SETTLE_MS } from "./auto-relaunch.ts";

beforeEach(() => void vi.useFakeTimers());

afterEach(() => void vi.useRealTimers());

function watched() {
  const state: { blocker: string | undefined } = { blocker: undefined };
  const heard: string[] = [];
  const check = autoRelaunch({
    blocker: () => state.blocker,
    relaunch: () => heard.push("relaunch"),
    waiting: (blocker) => heard.push(blocker),
  });

  return { state, heard, check };
}

test("it restarts only after a whole quiet minute, and a glance at the window starts the minute over", () => {
  const { state, heard, check } = watched();

  check();
  vi.advanceTimersByTime(SETTLE_MS - 1);
  check();
  state.blocker = "window_visible";
  check();
  check();
  state.blocker = undefined;
  check();
  vi.advanceTimersByTime(SETTLE_MS - 1);
  check();
  expect(heard).toEqual(["window_visible"]);
  vi.advanceTimersByTime(1);
  check();
  expect(heard).toEqual(["window_visible", "relaunch"]);
});

test("an attempt that ends without a restart isn't repeated for an hour", () => {
  const { heard, check } = watched();

  check();
  vi.advanceTimersByTime(SETTLE_MS);
  check();
  for (let passed = 0; passed < RETRY_MS - SETTLE_MS; passed += SETTLE_MS) {
    vi.advanceTimersByTime(SETTLE_MS);
    check();
  }
  expect(heard).toEqual(["relaunch"]);
  vi.advanceTimersByTime(SETTLE_MS);
  check();
  expect(heard).toEqual(["relaunch", "relaunch"]);
});
