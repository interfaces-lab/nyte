interface Point {
  readonly x: number;
  readonly y: number;
}

interface Strip {
  readonly thumb: number;
  readonly gap: number;
  readonly inset: number;
  readonly foldWidth: number;
}

/** Reserves the trailing fold control when locating the destination of a picked photo. */
export function stripPosition(strip: Strip, width: number, index: number): Point {
  "worklet";
  const step = strip.thumb + strip.gap;
  const available = width - 2 * strip.inset - strip.foldWidth;
  const columns = Math.max(1, Math.floor((available + strip.gap) / step));
  return {
    x: strip.inset + (index % columns) * step,
    y: strip.inset + Math.floor(index / columns) * step,
  };
}

/** Maps a downward pull across the strip to the fraction of the fold completed. */
export function foldProgress(translation: number, height: number): number {
  "worklet";
  return Math.min(1, Math.max(0, translation / Math.max(1, height)));
}

/** A quick pull commits a fold and a reversal cancels it. */
export function shouldFoldDraft(progress: number, velocity: number): boolean {
  "worklet";
  return velocity > 600 || (progress >= 0.5 && velocity > -180);
}

/** Moves a measured thumbnail into the leading stack in the one-line composer. */
export function draftStackOffset(
  origin: Point,
  depth: number,
  height: number,
  side: number,
  amount: number,
) {
  "worklet";
  if (amount === 0) return { x: 0, y: 0, scale: 1, rotate: 0 };
  return {
    x: (28 - depth * 5 - origin.x - side / 2) * amount,
    y: (height / 2 - origin.y - side / 2) * amount,
    scale: 1 + (30 / side - 1) * amount,
    rotate: (4 - depth * 8) * amount,
  };
}
