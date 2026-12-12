const FLING_POINTS_PER_SECOND = 500;
const CONTENT_OPEN_DISTANCE = 88;

/** A swipe starting in the middle can cover less than half the window before reaching the bezel. */
export function drawerWillOpen(
  progress: number,
  velocity: number,
  width: number,
  fromContent: boolean,
) {
  "worklet";
  if (Math.abs(velocity) > FLING_POINTS_PER_SECOND) return velocity > 0;
  const threshold = fromContent ? Math.min(CONTENT_OPEN_DISTANCE / width, 0.5) : 0.5;
  return progress > threshold;
}
