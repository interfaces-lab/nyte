export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Frame extends Point, Size {
  readonly radius: number;
}

export interface Zoom {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

export type DragMode = "pan" | "page" | "dismiss";

export const VIEWER = {
  maxScale: 4,
  doubleTapScale: 2.5,
  zoomedPast: 1.01,
  pageGap: 20,
  dismissDistance: 100,
  dismissVelocity: 800,
  keepVelocity: 200,
  pageVelocity: 500,
  dragShrink: 0.5,
  rubberBand: 0.55,
  pinchResistance: 0.35,
  enterScale: 0.92,
} as const;

/** Keeps the selected page and the neighbors reachable in one drag. */
export function viewerPages<T>(photos: readonly T[], current: number) {
  const pages: { at: number; photo: T }[] = [];
  for (let at = Math.max(0, current - 1); at <= Math.min(photos.length - 1, current + 1); at++) {
    const photo = photos[at];
    if (photo !== undefined) pages.push({ at, photo });
  }
  return pages;
}

/** Centers the entire photo in the viewer, using a square until the image loads. */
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

const NO_CROP = {
  x: 0,
  y: 0,
  widthScale: 1,
  heightScale: 1,
  imageX: 1,
  imageY: 1,
  radius: 0,
};

/** Scales the clip to the thumbnail and counter-scales the image to preserve its aspect ratio. */
export function photoCrop(fit: Frame, thumbnail: Frame | null, progress: number) {
  "worklet";

  if (progress >= 1 || fit.width === 0 || fit.height === 0) return NO_CROP;
  const remaining = 1 - Math.max(0, progress);
  if (thumbnail === null) {
    const scale = 1 - remaining * (1 - VIEWER.enterScale);
    return { ...NO_CROP, widthScale: scale, heightScale: scale };
  }
  const widthScale = (fit.width + remaining * (thumbnail.width - fit.width)) / fit.width;
  const heightScale = (fit.height + remaining * (thumbnail.height - fit.height)) / fit.height;
  const cover = Math.max(widthScale, heightScale);
  return {
    x: remaining * (thumbnail.x - fit.x + (thumbnail.width - fit.width) / 2),
    y: remaining * (thumbnail.y - fit.y + (thumbnail.height - fit.height) / 2),
    widthScale,
    heightScale,
    imageX: cover / widthScale,
    imageY: cover / heightScale,
    radius: (remaining * thumbnail.radius) / cover,
  };
}

/** Finds the largest zoomed offset that keeps the viewport covered on each axis. */
export function panLimit(fitted: Size, scale: number, screen: Size): Point {
  "worklet";

  return {
    x: Math.max(0, (fitted.width * scale - screen.width) / 2),
    y: Math.max(0, (fitted.height * scale - screen.height) / 2),
  };
}

function rubberBand(overshoot: number, dimension: number): number {
  "worklet";

  if (overshoot <= 0 || dimension <= 0) return 0;

  return (1 - 1 / ((overshoot * VIEWER.rubberBand) / dimension + 1)) * dimension;
}

/** Adds resistance to a pan beyond the edge of a photo. */
export function clampElastic(value: number, limit: number, dimension: number): number {
  "worklet";

  const past = Math.abs(value) - limit;

  if (past <= 0) return value;

  return Math.sign(value) * (limit + rubberBand(past, dimension));
}

/** Restricts an offset to the same limit on either side of center. */
export function clampTo(value: number, limit: number): number {
  "worklet";

  return Math.min(limit, Math.max(-limit, value));
}

/** Keeps the same image point centered after a resize unless that would expose empty space. */
export function resizeZoom(aspect: number, before: Size, after: Size, zoom: Zoom): Zoom {
  "worklet";

  const old = fitFrame(aspect, before);
  const fit = fitFrame(aspect, after);
  const scale = Math.max(1, Math.min(zoom.scale, VIEWER.maxScale));
  const limit = panLimit(fit, scale, after);
  const ratio = old.width > 0 ? (scale * fit.width) / (zoom.scale * old.width) : 0;
  return { scale, x: clampTo(zoom.x * ratio, limit.x), y: clampTo(zoom.y * ratio, limit.y) };
}

/** Resists pinch gestures past the zoom limits. */
export function pinchScale(raw: number): number {
  "worklet";

  if (raw < 1) return 1 - (1 - raw) * VIEWER.pinchResistance;

  if (raw > VIEWER.maxScale) {
    return VIEWER.maxScale + (raw - VIEWER.maxScale) * VIEWER.pinchResistance;
  }

  return raw;
}

/** Keeps the image point under the fingers as their center and scale change. */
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

/** Zooms toward a tapped point without leaving gaps beyond the photo. */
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

/** Locks a drag to one gesture from its initial direction, zoom and touch count. */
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

/** Returns the fraction of the screen height dragged downward. */
export function dismissProgress(translationY: number, height: number): number {
  "worklet";

  if (height <= 0) return 0;

  return Math.min(1, Math.max(0, translationY / height));
}

/** Dismisses after a downward fling or a sustained pull without a reversal. */
export function dismisses(translationY: number, velocityY: number): boolean {
  "worklet";

  if (velocityY > VIEWER.dismissVelocity) return true;

  return translationY > VIEWER.dismissDistance && velocityY > -VIEWER.keepVelocity;
}

/** Resolves a swipe to the nearest page or its immediate neighbor. */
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

/** Limits travel to a single page and resists dragging beyond either end. */
export function pageOffset(
  translation: number,
  index: number,
  count: number,
  width: number,
): number {
  "worklet";

  if (index === 0 && translation > 0) return rubberBand(translation, width);

  if (index === count - 1 && translation < 0) return -rubberBand(-translation, width);

  return clampTo(translation, width + VIEWER.pageGap);
}
