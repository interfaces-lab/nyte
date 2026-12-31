import { describe, expect, it } from "vitest";
import {
  busyHandoff,
  INITIAL_SURFACE,
  photoGrid,
  surfaceReducer,
} from "../src/composer/attachment-surface-state.ts";

describe("photo grid layout", () => {
  it("reserves the full cell height while the panel opens at a fraction of its final scale", () => {
    const grid = photoGrid(378, 0.5);
    expect(grid.numColumns).toBe(3);
    expect(grid.getFixedItemSize()).toBeCloseTo(125.66667);
    expect(grid.getFixedItemSize() * 3 + 1).toBe(378);
    expect(photoGrid(296, 0.5).getFixedItemSize()).toBeCloseTo(98.33333);
  });
});

describe("attachment menu transitions", () => {
  for (const mode of ["photos", "camera"] as const) {
    it(`keeps the ${mode} panel mounted until Back has finished shrinking it`, () => {
      const asking = surfaceReducer(INITIAL_SURFACE, { kind: "ask", handoff: mode });
      expect(busyHandoff(asking.task)).toBe(mode);
      expect(asking.panel).toBeUndefined();
      const open = surfaceReducer(asking, { kind: "extend", mode, notice: undefined });
      expect(open).toEqual({ panel: { mode, extended: true }, task: undefined, notice: undefined });
      const closing = surfaceReducer(open, { kind: "collapse" });
      expect(closing.panel).toEqual({ mode, extended: false });
      expect(surfaceReducer(closing, { kind: "unmount" })).toEqual(INITIAL_SURFACE);
    });
  }

  it("ignores an old collapse completion after the other panel opens", () => {
    const photos = surfaceReducer(INITIAL_SURFACE, {
      kind: "extend",
      mode: "photos",
      notice: "No photos",
    });
    const closing = surfaceReducer(photos, { kind: "collapse" });
    const camera = surfaceReducer(closing, { kind: "extend", mode: "camera", notice: undefined });
    expect(surfaceReducer(camera, { kind: "unmount" })).toBe(camera);
    const capture = surfaceReducer(camera, { kind: "capture" });
    expect(capture.task).toEqual({ kind: "capturing" });
    expect(surfaceReducer(capture, { kind: "end" })).toEqual(camera);
  });
});
