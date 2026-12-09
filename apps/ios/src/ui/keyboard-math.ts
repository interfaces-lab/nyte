/** Pure keyboard positioning math shared by the dock wrapper, composer overlays, and tests. */

export interface KeyboardFrame {
  readonly screenY: number;
  readonly height: number;
}

/**
 * Vertical translation for a dock anchored at the bottom of a scene whose bottom sits
 * `bottomInset` points above the physical window bottom.
 *
 * Never returns a positive value: a hardware keyboard shortcut bar (~55pt) or floating iPad
 * keyboard (0pt) shorter than `bottomInset` (e.g. 86pt above the bottom tray) leaves the dock
 * resting at `0` instead of pushing it downward into the tray or clipping it.
 */
export function dockTranslateY(
  keyboardHeight: number,
  bottomInset: number,
  enabled: boolean,
): number {
  "worklet";

  if (!enabled) return 0;

  const lift = keyboardHeight - bottomInset;

  return lift > 0 ? -lift : 0;
}

/**
 * Distance from the physical window bottom to the composer capsule's bottom edge.
 * Matches `dockTranslateY` identically across closed, hardware-bar, interactive-drag, and open states.
 */
export function dockBottomFromWindow(
  keyboardHeight: number,
  windowBottomInset: number,
  gap: number,
): number {
  "worklet";

  return Math.max(windowBottomInset, keyboardHeight) + gap;
}

/**
 * Computes the true bottom-docked keyboard overlap in window points from a React Native
 * `KeyboardEvent.endCoordinates` rect. Returns `0` when hidden or when the keyboard is floating
 * / undocked above the bottom edge (such as the iPad floating keyboard).
 */
export function keyboardOverlapFromFrame(screenHeight: number, frame: KeyboardFrame): number {
  if (screenHeight <= 0 || frame.height <= 0) return 0;

  const docked = frame.screenY + frame.height >= screenHeight - 1;

  if (!docked) return 0;

  return Math.max(0, Math.min(screenHeight, screenHeight - frame.screenY));
}
