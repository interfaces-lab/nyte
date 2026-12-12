import { describe, expect, it } from "vitest";
import { drawerWillOpen } from "../src/ui/drawer-motion.ts";

describe("sidebar swipe", () => {
  it("opens from the center on a deliberate drag without requiring a fling", () => {
    for (const width of [375, 440, 768]) {
      expect(drawerWillOpen(100 / width, 30, width, true)).toBe(true);
      expect(drawerWillOpen(50 / width, 30, width, true)).toBe(false);
    }
  });
  it("preserves the halfway threshold at the edge and when closing", () => {
    expect(drawerWillOpen(0.35, 20, 440, false)).toBe(false);
    expect(drawerWillOpen(0.65, -20, 440, false)).toBe(true);
  });
  it("honors quick flicks and reversals", () => {
    expect(drawerWillOpen(0.1, 600, 440, true)).toBe(true);
    expect(drawerWillOpen(0.65, -600, 440, true)).toBe(false);
  });
});
