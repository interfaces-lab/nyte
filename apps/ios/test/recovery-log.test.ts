import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createRecoveryLog,
  describeRecovery,
  RECOVERIES_KEPT,
} from "../src/computers/recovery-log.ts";
import type { RecoveryStorage } from "../src/computers/recovery-log.ts";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-12-21T10:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

function memory(text?: string): RecoveryStorage {
  let kept = text;

  return {
    read: () => kept,
    write: (next) => {
      kept = next;
    },
  };
}

it("times each step from the return, keeps the first of each, and stops at the feed", () => {
  const storage = memory();
  const log = createRecoveryLog(storage);
  log.mark("dial");
  expect(log.get()).toEqual([]);

  log.begin("foreground", 90_000);
  vi.advanceTimersByTime(45);
  log.mark("node");
  log.mark("dial");
  vi.advanceTimersByTime(300);
  log.mark("dial");
  log.mark("open");
  vi.advanceTimersByTime(20);
  log.mark("feed");
  vi.advanceTimersByTime(5000);
  log.mark("socket");

  const [kept] = createRecoveryLog(storage).get();
  expect(kept?.steps).toEqual({ node: 45, dial: 45, open: 345, feed: 365 });
  expect(kept && describeRecovery(kept)).toBe(
    "2026-12-21T10:00:00.000Z foreground after 90 s, node 45 ms, dial 45 ms, open 345 ms, feed 365 ms",
  );
});

it("counts the dials, and says which words were on screen until the feed", () => {
  const log = createRecoveryLog(memory());
  log.begin("launch", 0);
  log.dialled();
  vi.advanceTimersByTime(3000);
  log.showed("Connecting\u2026");
  log.dialled();
  log.mark("feed");
  log.showed("Offline");
  log.dialled();

  const kept = log.get().at(0);
  expect(kept && describeRecovery(kept)).toBe(
    "2026-12-21T10:00:00.000Z launch, dial 0 ms, feed 3000 ms, 2 dials, showed Connecting\u2026 at 3000 ms",
  );
});

it("keeps the latest 50, and starts empty from text it can't read", () => {
  const log = createRecoveryLog(memory("{not json"));
  expect(log.get()).toEqual([]);
  for (let index = 0; index < RECOVERIES_KEPT + 5; index += 1) log.begin("path", index);

  expect(log.get()).toHaveLength(RECOVERIES_KEPT);
  expect(log.get().at(0)?.awayMs).toBe(5);
});
