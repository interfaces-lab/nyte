import { describe, expect, it } from "vitest";
import {
  VIEWER,
  fitFrame,
  pageOffset,
  photoCrop,
  resizeZoom,
  settlePage,
  viewerPages,
} from "../src/chat/photo-viewer-geometry.ts";

describe("photo paging", () => {
  it("keeps a long drag inside the mounted neighbor", () => {
    expect(pageOffset(-440, 3, 10, 390)).toBe(-390 - VIEWER.pageGap);
    expect(pageOffset(440, 3, 10, 390)).toBe(390 + VIEWER.pageGap);
    expect(settlePage(3, -440, 0, 390, 10)).toBe(4);
    expect(settlePage(3, 440, 0, 390, 10)).toBe(2);
  });

  it("keeps only the current photo and its neighbors with their original positions", () => {
    const photos = Array.from({ length: 10 }, (_, at) => ({ key: String(at) }));
    expect(viewerPages(photos, 0).map((page) => page.at)).toEqual([0, 1]);
    expect(viewerPages(photos, 5).map((page) => page.at)).toEqual([4, 5, 6]);
    expect(viewerPages(photos, 9).map((page) => page.at)).toEqual([8, 9]);
    expect(viewerPages(photos, 5)[1]?.photo).toBe(viewerPages(photos, 6)[0]?.photo);
    expect(viewerPages(["only"], 0)).toEqual([{ at: 0, photo: "only" }]);
  });
});

describe("thumbnail transition", () => {
  const fit = fitFrame(2, { width: 400, height: 800 });
  const thumb = { x: 24, y: 156, width: 120, height: 120, radius: 14 };

  it("lands on the thumbnail's exact bounds without stretching a landscape photo", () => {
    const crop = photoCrop(fit, thumb, 0);
    expect(crop.x + 200).toBe(84);
    expect(crop.y + 400).toBe(216);
    expect(crop.widthScale * fit.width).toBe(120);
    expect(crop.heightScale * fit.height).toBe(120);
    expect(crop.imageX * crop.widthScale).toBeCloseTo(crop.imageY * crop.heightScale);
  });

  it("reveals a tall photo continuously and removes all cropping at rest", () => {
    const portrait = fitFrame(0.25, { width: 400, height: 800 });
    const crop = photoCrop(portrait, thumb, 0.5);
    expect(crop.imageX * crop.widthScale).toBeCloseTo(crop.imageY * crop.heightScale);
    expect(crop.widthScale * portrait.width).toBe(160);
    expect(crop.heightScale * portrait.height).toBeCloseTo(460);
    expect(photoCrop(portrait, thumb, 1)).toEqual({
      x: 0,
      y: 0,
      widthScale: 1,
      heightScale: 1,
      imageX: 1,
      imageY: 1,
      radius: 0,
    });
  });

  it("uses a centered fade when the source is gone and handles the first empty layout", () => {
    expect(photoCrop(fit, null, 0)).toMatchObject({ x: 0, y: 0, widthScale: VIEWER.enterScale });
    const empty = fitFrame(0, { width: 0, height: 0 });
    expect(photoCrop(empty, thumb, 0)).toEqual(photoCrop(fit, thumb, 1));
  });
});

describe("photo layout changes", () => {
  it("preserves the center of a zoomed photo and clamps it to the resized viewport", () => {
    const portrait = { width: 400, height: 800 };
    const landscape = { width: 800, height: 400 };
    const zoom = { scale: 2, x: 125, y: 150 };
    expect(resizeZoom(0.5, portrait, landscape, zoom)).toEqual({ scale: 2, x: 0, y: 75 });
    expect(resizeZoom(2, landscape, portrait, zoom)).toEqual({ scale: 2, x: 62.5, y: 0 });
  });
});
