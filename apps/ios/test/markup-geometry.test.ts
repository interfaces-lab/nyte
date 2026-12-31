import { describe, expect, it } from "vitest";
import {
  completedSegment,
  liveStrokePath,
  markupSpot,
  movePhoto,
  strokePath,
} from "../src/annotate/markup-geometry.ts";
import type { Spot } from "../src/media/staged-photos.ts";

const size = { width: 400, height: 200 };
const fit = { x: 0, y: 0, scale: 1 };

describe("markup coordinates", () => {
  it("keeps the same photo point beneath moving fingers while zooming", () => {
    const start = { x: 140, y: 110 };
    const end = { x: 120, y: 140 };
    const zoom = movePhoto(fit, size, start, end, 2);
    expect(markupSpot(end, size, zoom)).toEqual(markupSpot(start, size, fit));
    const panned = movePhoto(zoom, size, end, start, 2);
    expect(markupSpot(start, size, panned)).toEqual(markupSpot(start, size, fit));
    expect(markupSpot({ x: 70, y: 55 }, { width: 200, height: 100 }, panned)).toEqual(
      markupSpot(start, size, fit),
    );
  });

  it("stops at the edges and fits the entire photo again when pinched closed", () => {
    const center = { x: 200, y: 100 };
    const edge = { x: 2000, y: -2000 };
    const zoom = movePhoto(fit, size, center, edge, 20);
    expect(zoom.scale).toBe(4);
    expect(markupSpot({ x: 0, y: 200 }, size, zoom)).toEqual({ x: 0, y: 1 });
    expect(markupSpot(center, size, zoom)).toEqual({ x: 0.125, y: 0.875 });
    expect(movePhoto(zoom, size, center, edge, 0.1)).toEqual(fit);
    expect(markupSpot(edge, size, fit)).toEqual({ x: 1, y: 0 });
  });
});

describe("drawing a stroke", () => {
  it("retains every point, overlapping adjacent segments at one shared endpoint", () => {
    const points: Spot[] = [];
    const drawn: Spot[] = [];
    let segments = 0;
    for (let index = 0; index < 1000; index++) {
      points.push({ x: index / 1000, y: index % 2 });
      const segment = completedSegment(points);
      if (segment !== undefined) {
        expect(segment[0]).toEqual(drawn.at(-1) ?? points[0]);
        drawn.push(...segment.slice(segments === 0 ? 0 : 1));
        segments += 1;
      }
      const live = liveStrokePath(points, size, segments);
      expect(live).toEqual(strokePath(points.slice(Math.max(0, drawn.length - 1)), size));
      expect(liveStrokePath(points, size, 0).split(",").length).toBeLessThanOrEqual(130);
    }
    expect(segments).toBeGreaterThan(1);
    expect(drawn).toEqual(points.slice(0, drawn.length));
    expect(strokePath(points.slice(0, 3), size)).toBe("M0,0 0.4,200 0.8,0");
    expect(liveStrokePath([], size, 0)).toBe("");
  });
});
