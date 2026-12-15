/** A 2D screen coordinate or offset in display-independent pixels. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** A rectangular size in display-independent pixels. */
export interface Size {
  readonly width: number;
  readonly height: number;
}

/** A screen rectangle in display-independent pixels. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Pixel offset applied when cascading a new window from an existing window. */
export const CASCADE_OFFSET = 28;

/** Returns whether `point` lies on or inside `rect`. */
export function insideRect(point: Point, rect: Rect): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;

  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

/** Clamps `bounds` so the window fits completely inside `workArea`. */
export function fitBounds(bounds: Rect, workArea: Rect): Rect {
  const width = Math.max(0, Math.min(bounds.width, workArea.width));
  const height = Math.max(0, Math.min(bounds.height, workArea.height));
  const maxX = workArea.x + Math.max(0, workArea.width - width);
  const maxY = workArea.y + Math.max(0, workArea.height - height);
  const x = Math.max(workArea.x, Math.min(bounds.x, maxX));
  const y = Math.max(workArea.y, Math.min(bounds.y, maxY));

  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}

/** Computes bounds for a torn-off window aligned under `point` by `grabOffset`, clamped to `workArea`. */
export function tearOffBounds(point: Point, grabOffset: Point, size: Size, workArea: Rect): Rect {
  return fitBounds(
    {
      x: point.x - grabOffset.x,
      y: point.y - grabOffset.y,
      width: size.width,
      height: size.height,
    },
    workArea,
  );
}

/** Computes bounds for a new window offset by `(28, 28)` from `source`, clamped to `workArea`. */
export function cascadeBounds(source: Rect, workArea: Rect): Rect {
  return fitBounds(
    {
      x: source.x + CASCADE_OFFSET,
      y: source.y + CASCADE_OFFSET,
      width: source.width,
      height: source.height,
    },
    workArea,
  );
}

/**
 * Where a Nyte Code window goes when another window opens it: in the room to that window's right, else to its
 * left, at most as wide as it and as tall, so the two tile the display; with no room on either side, cascaded.
 */
export function besideBounds(current: Rect, workArea: Rect, minWidth: number): Rect {
  const y = Math.max(current.y, workArea.y);
  const height = Math.min(current.height, workArea.y + workArea.height - y);
  const right = workArea.x + workArea.width - (current.x + current.width);
  const left = current.x - workArea.x;

  if (right >= minWidth) {
    return { x: current.x + current.width, y, width: Math.min(current.width, right), height };
  }

  if (left >= minWidth) {
    const width = Math.min(current.width, left);

    return { x: current.x - width, y, width, height };
  }

  return cascadeBounds(current, workArea);
}
