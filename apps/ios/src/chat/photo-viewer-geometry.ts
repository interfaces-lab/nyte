/**
 * Where the photo viewer draws a photo and what a gesture on it decides. Every function runs as a
 * worklet on the UI thread, frame by frame, and has no React or native imports so tests can run it.
 */

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** A rectangle in the viewer's coordinates, with its corner radius. */
export interface Frame extends Point, Size {
  readonly radius: number;
}

/** A zoom: how much the photo is scaled about its centre, and how far that centre has moved. */
export interface Zoom {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

/** What a one-finger drag does, decided when it starts. */
export type DragMode = "pan" | "page" | "dismiss";

export const VIEWER = {
  maxScale: 4,
  doubleTapScale: 2.5,
  /** Scales within this of 1 count as not zoomed. */
  zoomedPast: 1.01,
  pageGap: 20,
  /** A drag dismisses past this many points down, or flung down this fast in points a second. */
  dismissDistance: 100,
  dismissVelocity: 800,
  /** A drag that ends moving up faster than this keeps the photo open even past the distance. */
  keepVelocity: 200,
  /** A page turns past half the screen, or flung sideways this fast. */
  pageVelocity: 500,
  /** How much a drag to dismiss shrinks the photo once it has travelled a full screen down. */
  dragShrink: 0.5,
  /** iOS's rubber band constant: how stiffly a drag past an edge resists. */
  rubberBand: 0.55,
  /** A pinch below 1 or above the most zoom moves this fraction of the finger's change. */
  pinchResistance: 0.35,
  /** Where a photo with no thumbnail on screen fades in from, as a fraction of its full size. */
  enterScale: 0.92,
} as const;

/** The photo fitted inside `screen` and centred, at `aspect` (width over height). */
export function fitFrame(aspect: number, screen: Size): Frame {
  "worklet";

  if (!(aspect > 0) || screen.width <= 0 || screen.height <= 0) {
    const side = Math.max(0, Math.min(screen.width, screen.height));

    return {
      x: (screen.width - side) / 2,
      y: (screen.height - side) / 2,
      width: side,
      height: side,
      radius: 0,
    };
  }

  const width = Math.min(screen.width, screen.height * aspect);
  const height = width / aspect;

  return {
    x: (screen.width - width) / 2,
    y: (screen.height - height) / 2,
    width,
    height,
    radius: 0,
  };
}

/** `frame` scaled about its own centre. */
export function scaleFrame(frame: Frame, scale: number): Frame {
  "worklet";

  const width = frame.width * scale;
  const height = frame.height * scale;

  return {
    x: frame.x + (frame.width - width) / 2,
    y: frame.y + (frame.height - height) / 2,
    width,
    height,
    radius: frame.radius * scale,
  };
}

/** The frame `progress` of the way from `from` to `to`. */
export function lerpFrame(from: Frame, to: Frame, progress: number): Frame {
  "worklet";

  const mix = (a: number, b: number) => a + (b - a) * progress;

  return {
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    width: mix(from.width, to.width),
    height: mix(from.height, to.height),
    radius: mix(from.radius, to.radius),
  };
}

/** How far a photo fitted at `fitted` and zoomed to `scale` can move each way before an edge shows. */
export function panLimit(fitted: Size, scale: number, screen: Size): Point {
  "worklet";

  return {
    x: Math.max(0, (fitted.width * scale - screen.width) / 2),
    y: Math.max(0, (fitted.height * scale - screen.height) / 2),
  };
}

/** How far something dragged `overshoot` past an edge moves, along an axis `dimension` long. */
export function rubberBand(overshoot: number, dimension: number): number {
  "worklet";

  if (overshoot <= 0 || dimension <= 0) return 0;

  return (1 - 1 / ((overshoot * VIEWER.rubberBand) / dimension + 1)) * dimension;
}

/** `value` held within ±`limit`, with a rubber band past it. */
export function clampElastic(value: number, limit: number, dimension: number): number {
  "worklet";

  const past = Math.abs(value) - limit;

  if (past <= 0) return value;

  return Math.sign(value) * (limit + rubberBand(past, dimension));
}

/** `value` held within ±`limit`. */
export function clampTo(value: number, limit: number): number {
  "worklet";

  return Math.min(limit, Math.max(-limit, value));
}

/** A pinch's raw scale, resisting below 1 and past the most zoom. */
export function pinchScale(raw: number): number {
  "worklet";

  if (raw < 1) return 1 - (1 - raw) * VIEWER.pinchResistance;

  if (raw > VIEWER.maxScale) {
    return VIEWER.maxScale + (raw - VIEWER.maxScale) * VIEWER.pinchResistance;
  }

  return raw;
}

/**
 * The offset that keeps the point under a pinch's focal point there as it scales: the point that
 * sat under `focalStart` at `start` lands under `focal` at `scale`. Points are relative to `center`,
 * where the unzoomed photo's centre is.
 */
export function zoomAbout(
  start: Zoom,
  focalStart: Point,
  focal: Point,
  scale: number,
  center: Point,
): Point {
  "worklet";

  const photoX = (focalStart.x - center.x - start.x) / start.scale;
  const photoY = (focalStart.y - center.y - start.y) / start.scale;

  return { x: focal.x - center.x - scale * photoX, y: focal.y - center.y - scale * photoY };
}

/** Where a double tap at `point` zooms in to: the tapped spot stays put, and no edge shows. */
export function doubleTapZoom(point: Point, fitted: Frame, screen: Size): Zoom {
  "worklet";

  const fill = Math.max(screen.width / fitted.width, screen.height / fitted.height);
  const scale = Math.min(VIEWER.maxScale, Math.max(VIEWER.doubleTapScale, fill));
  const limit = panLimit(fitted, scale, screen);
  const center = { x: screen.width / 2, y: screen.height / 2 };

  return {
    scale,
    x: clampTo((point.x - center.x) * (1 - scale), limit.x),
    y: clampTo((point.y - center.y) * (1 - scale), limit.y),
  };
}

/**
 * What a drag does: pans a zoomed photo or one under two fingers, turns the page when it starts
 * sideways and there is another page, and otherwise drags the photo away to dismiss it.
 */
export function dragMode(
  scale: number,
  translation: Point,
  pointers: number,
  pages: number,
): DragMode {
  "worklet";

  if (scale > VIEWER.zoomedPast || pointers > 1) return "pan";

  return pages > 1 && Math.abs(translation.x) > Math.abs(translation.y) ? "page" : "dismiss";
}

/** How far a drag to dismiss has gone, 0 to 1, for dimming the background and shrinking the photo. */
export function dismissProgress(translationY: number, height: number): number {
  "worklet";

  if (height <= 0) return 0;

  return Math.min(1, Math.max(0, translationY / height));
}

/** Whether a drag released at `translationY` moving at `velocityY` dismisses the viewer. */
export function dismisses(translationY: number, velocityY: number): boolean {
  "worklet";

  if (velocityY > VIEWER.dismissVelocity) return true;

  return translationY > VIEWER.dismissDistance && velocityY > -VIEWER.keepVelocity;
}

/** The page a sideways drag on page `index` of `count` settles on: a fling's direction, else past half. */
export function settlePage(
  index: number,
  offset: number,
  velocity: number,
  width: number,
  count: number,
): number {
  "worklet";

  let next = index;

  if (Math.abs(velocity) > VIEWER.pageVelocity) next = velocity < 0 ? index + 1 : index - 1;
  else if (Math.abs(offset) > width / 2) next = offset < 0 ? index + 1 : index - 1;

  return Math.min(count - 1, Math.max(0, next));
}

/** A sideways drag on page `index`, resisting past the first and last pages. */
export function pageOffset(
  translation: number,
  index: number,
  count: number,
  width: number,
): number {
  "worklet";

  if (index === 0 && translation > 0) return rubberBand(translation, width);

  if (index === count - 1 && translation < 0) return -rubberBand(-translation, width);

  return translation;
}
