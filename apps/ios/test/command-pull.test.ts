import { describe, expect, it } from "vitest";
import {
  COMMAND_REVEAL,
  commandPullDistance,
  commandPullFeedback,
} from "../src/inbox/command-pull.ts";

function scroll(y: number, top = 0) {
  return { contentOffset: { x: 0, y }, contentInset: { top, bottom: 0, left: 0, right: 0 } };
}

describe("pull for commands", () => {
  it("does not move the toolbar at rest or when reading farther down", () => {
    expect(commandPullDistance(scroll(0))).toBe(0);
    expect(commandPullDistance(scroll(230))).toBe(0);
    expect(commandPullFeedback(0, false)).toEqual({ travel: 0, opacity: 0, armed: false });
  });
  it("excludes the native inset exactly once and respects explicitly padded scroll views", () => {
    expect(commandPullDistance(scroll(-116), 116)).toBe(0);
    expect(commandPullDistance(scroll(-138, 116), 90)).toBe(22);
    expect(commandPullDistance(scroll(-78), 56)).toBe(22);
    expect(commandPullDistance(scroll(-22))).toBe(22);
  });
  it("hides tiny bounces and reveals the cue well before release", () => {
    expect(commandPullFeedback(8, false).opacity).toBe(0);
    const mid = commandPullFeedback(22, false);
    expect(mid.opacity).toBeGreaterThan(0);
    expect(mid.opacity).toBeLessThan(1);
    expect(commandPullFeedback(34, false)).toEqual({ travel: 34, opacity: 1, armed: false });
  });
  it("caps toolbar travel and arms only after a deliberate pull", () => {
    expect(commandPullFeedback(63, false).armed).toBe(false);
    expect(commandPullFeedback(64, false)).toEqual({
      travel: COMMAND_REVEAL,
      opacity: 1,
      armed: true,
    });
    expect(commandPullFeedback(500, true).travel).toBe(COMMAND_REVEAL);
  });
  it("keeps a steady selection near the threshold and cancels on a real reversal", () => {
    let armed = false;
    const decisions = [40, 64, 62, 54, 53, 55, 64, 0].map((distance) => {
      armed = commandPullFeedback(distance, armed).armed;
      return armed;
    });
    expect(decisions).toEqual([false, true, true, true, false, false, true, false]);
  });
});
