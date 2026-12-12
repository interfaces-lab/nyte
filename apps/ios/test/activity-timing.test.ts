import { describe, expect, it } from "vitest";
import { activityDelay, activityElapsed } from "../src/chat/activity-timing.ts";

describe("activity labels", () => {
  it("keeps the first label for 800 ms, even as newer labels arrive", () => {
    const shownAt = 10_000;
    for (const updateAt of [10_025, 10_240, 10_700, 10_799]) {
      expect(updateAt + activityDelay(shownAt, updateAt)).toBe(10_800);
    }
    expect(activityDelay(shownAt, 10_800)).toBe(0);
    expect(activityDelay(shownAt, 15_000)).toBe(0);
  });

  it("keeps elapsed time out of the first minute and rounds down thereafter", () => {
    const started = 15_123;
    expect(activityElapsed(started, started - 900)).toBe(0);
    expect(activityElapsed(started, started + 59_999)).toBe(0);
    expect(activityElapsed(started, started + 60_000)).toBe(60_000);
    expect(activityElapsed(started, started + 119_999)).toBe(60_000);
    expect(activityElapsed(started, started + 120_000)).toBe(120_000);
  });
});
