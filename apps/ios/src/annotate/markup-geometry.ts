import { clampTo, VIEWER, zoomAbout } from "../chat/photo-viewer-geometry.ts";
import type { Point, Size, Zoom } from "../chat/photo-viewer-geometry.ts";
import type { Spot } from "../media/staged-photos.ts";

const CENTER = { x: 0.5, y: 0.5 };

/** Zoom around the fingers, storing pan as a fraction of the unscaled photo for resizes. */
export function movePhoto(start: Zoom, size: Size, from: Point, to: Point, scale: number): Zoom {
  "worklet";
  if (scale <= 1) return { x: 0, y: 0, scale: 1 };
  const next = Math.min(scale, VIEWER.maxScale);
  const moved = zoomAbout(
    start,
    { x: from.x / size.width, y: from.y / size.height },
    { x: to.x / size.width, y: to.y / size.height },
    next,
    CENTER,
  );
  const limit = (next - 1) / 2;
  return { x: clampTo(moved.x, limit), y: clampTo(moved.y, limit), scale: next };
}

/** Map a gesture in the viewport back to the original photo for drawing and export. */
export function markupSpot(point: Point, size: Size, zoom: Zoom): Spot {
  "worklet";
  return {
    x: Math.min(1, Math.max(0, (point.x / size.width - 0.5 - zoom.x) / zoom.scale + 0.5)),
    y: Math.min(1, Math.max(0, (point.y / size.height - 0.5 - zoom.y) / zoom.scale + 0.5)),
  };
}

const SEGMENT_EDGES = 64;

/** Return each finished piece once, keeping its last sample as the start of the next piece. */
export function completedSegment(points: readonly Spot[]): readonly Spot[] | undefined {
  "worklet";
  if (points.length <= SEGMENT_EDGES || (points.length - 1) % SEGMENT_EDGES !== 0) return;
  return points.slice(-SEGMENT_EDGES - 1);
}

/** Draw normalized samples as an SVG path at the current photo size. */
export function strokePath(points: readonly Spot[], size: Size, start = 0): string {
  "worklet";
  let path = "";
  for (let i = start; i < points.length; i++) {
    const point = points[i];
    if (point === undefined) continue;
    path += `${i === start ? "M" : " "}${String(point.x * size.width)},${String(point.y * size.height)}`;
  }
  return path;
}

/** Keep up to one completed segment on the UI thread while React mounts its static path. */
export function liveStrokePath(points: readonly Spot[], size: Size, mounted: number): string {
  "worklet";
  const completed = Math.floor((points.length - 1) / SEGMENT_EDGES);
  const start = Math.max(0, completed - 1, Math.min(mounted, completed)) * SEGMENT_EDGES;
  return strokePath(points, size, start);
}
