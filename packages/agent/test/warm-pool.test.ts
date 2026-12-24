import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createWarmPool } from "../src/harness/session.ts";
import type { WarmEntry } from "../src/harness/session.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("an idle session closes after its wait, and one with a subagent at work only once that ends", async () => {
  const closed: string[] = [];
  let working = true;
  const entry = (name: string, isBusy: () => boolean): WarmEntry => ({
    cwd: "/repo",
    lastEntry: "entry_1",
    instructions: undefined,
    hasExited: () => false,
    isBusy,
    close: async () => void closed.push(name),
  });
  const pool = createWarmPool<WarmEntry>(1000);

  pool.park(
    "idle",
    entry("idle", () => false),
  );
  pool.park(
    "busy",
    entry("busy", () => working),
  );
  await vi.advanceTimersByTimeAsync(5000);
  expect(closed).toEqual(["idle"]);

  working = false;
  await vi.advanceTimersByTimeAsync(1000);
  expect(closed).toEqual(["idle", "busy"]);
});
