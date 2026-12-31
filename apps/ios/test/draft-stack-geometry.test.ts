import { describe, expect, it } from "vitest";
import {
  draftStackOffset,
  foldProgress,
  shouldFoldDraft,
  stripPosition,
} from "../src/composer/draft-stack-geometry.ts";

describe("photo strip placement", () => {
  it("reserves the chevron column when a fifth thumbnail would overlap it", () => {
    const strip = { thumb: 56, gap: 10, inset: 12, foldWidth: 44 };
    expect(stripPosition(strip, 370, 3)).toEqual({ x: 210, y: 12 });
    expect(stripPosition(strip, 370, 4)).toEqual({ x: 12, y: 78 });
    expect(stripPosition(strip, 288, 3)).toEqual({ x: 12, y: 78 });
    expect(stripPosition(strip, 60, 1)).toEqual({ x: 12, y: 78 });
  });
});

describe("folding a draft", () => {
  it("follows the finger and returns a short or reversed drag to the open strip", () => {
    expect(foldProgress(-9, 80)).toBe(0);
    expect(foldProgress(40, 80)).toBe(0.5);
    expect(foldProgress(900, 80)).toBe(1);
    expect(shouldFoldDraft(0.2, 35)).toBe(false);
    expect(shouldFoldDraft(0.2, 900)).toBe(true);
    expect(shouldFoldDraft(0.8, -800)).toBe(false);
    expect(shouldFoldDraft(0.6, 0)).toBe(true);
  });

  it("gathers the last three photos into one spot, even from another row", () => {
    const photo = { x: 140, y: 78 };
    const top = draftStackOffset(photo, 0, 52, 56, 1);
    const behind = draftStackOffset({ x: 6, y: 12 }, 2, 52, 56, 1);
    expect(top.x + photo.x + 28).toBe(28);
    expect(behind.x + 6 + 28).toBe(18);
    expect(top.y + photo.y + 28).toBe(26);
    expect(behind.y + 12 + 28).toBe(26);
    expect(top.scale * 56).toBeCloseTo(30);
    expect(top.rotate).toBeGreaterThan(behind.rotate);
    expect(draftStackOffset(photo, 0, 52, 56, 0)).toMatchObject({
      x: 0,
      y: 0,
      scale: 1,
      rotate: 0,
    });
  });
});
