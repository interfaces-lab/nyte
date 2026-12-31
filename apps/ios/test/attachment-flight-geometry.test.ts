import { describe, expect, it } from "vitest";
import { flightTransform, landingFrame } from "../src/composer/attachment-flight-geometry.ts";

const cell = { x: 20, y: 120, width: 128, height: 128, radius: 12 };
const slot = { x: 80, y: 500, width: 56, height: 56, radius: 12 };
const done = { x: 290, y: 700, width: 28, height: 28, radius: 14 };

describe("attachment flight", () => {
  it("moves the center while the photo scales, keeping its apparent corner radius", () => {
    expect(flightTransform(cell, slot, 0)).toEqual({
      transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
      borderRadius: 12,
    });
    expect(flightTransform(cell, slot, 1)).toEqual({
      transform: [{ translateX: 24 }, { translateY: 344 }, { scale: 56 / 128 }],
      borderRadius: (12 * 128) / 56,
    });
  });

  it("lands in the strip even when Done is pressed before the selection finishes", () => {
    const origin = { x: 16, y: 376 };
    const button = { ...done, x: done.x + origin.x, y: done.y + origin.y };
    const landing = landingFrame(slot, button, 0, origin);
    expect(landing.y - origin.y).toBe(slot.y);
    expect(landing.x - origin.x).toBe(slot.x);
    expect(landingFrame(slot, button, 0.5, origin).y - origin.y).toBe(600);
    expect(landingFrame(slot, button, 1, origin)).toBe(button);
  });

  it("tracks the button as the panel closes onto the current composer slot", () => {
    expect(landingFrame(slot, done, 1)).toEqual(done);
    expect(landingFrame(slot, done, 0)).toEqual(slot);
    expect(landingFrame(slot, done, 0.5)).toEqual({
      x: 185,
      y: 600,
      width: 42,
      height: 42,
      radius: 13,
    });
    expect(landingFrame(slot, undefined, 1)).toEqual(slot);
  });
});
