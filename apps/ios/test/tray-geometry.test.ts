import { describe, expect, it } from "vitest";
import { slotAt, slotCenter, trayMenuCenter, TRAY_SLOT } from "../src/inbox/tray-geometry.ts";

describe("bottom tray selection", () => {
  it("accepts the full slot, including the gap between visible symbols", () => {
    expect([0, 85, 86, 171, 172, 257].map((x) => slotAt(x, 3))).toEqual([0, 0, 1, 1, 2, 2]);
    for (const index of [0, 1, 2]) expect(slotAt(slotCenter(index), 3)).toBe(index);
  });
  it("holds a drag preview through small reversals, but never biases a fresh tap", () => {
    expect(slotAt(TRAY_SLOT + 3, 3, 0)).toBe(0);
    expect(slotAt(TRAY_SLOT + 3, 3)).toBe(1);
    expect(slotAt(TRAY_SLOT + 8, 3, 0)).toBe(1);
    expect(slotAt(TRAY_SLOT - 3, 3, 1)).toBe(1);
    expect(slotAt(TRAY_SLOT - 8, 3, 1)).toBe(0);
  });
  it("clamps overshoot and accepts a fast scrub across multiple slots", () => {
    expect(slotAt(-20, 3, 1)).toBe(0);
    expect(slotAt(310, 3, 0)).toBe(2);
    expect(slotAt(215, 3, 0)).toBe(2);
  });
  it("anchors recents within the actual pane after a resize", () => {
    expect([0, 1, 2].map((i) => trayMenuCenter(i, 3, 440))).toEqual([134, 220, 306]);
    expect([0, 1, 2].map((i) => trayMenuCenter(i, 3, 320))).toEqual([74, 160, 246]);
  });
});
