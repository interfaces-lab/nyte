export interface KeyboardFrame {
  readonly screenY: number;
  readonly height: number;
}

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

export function dockBottomFromWindow(
  keyboardHeight: number,
  windowBottomInset: number,
  gap: number,
): number {
  "worklet";

  return Math.max(windowBottomInset, keyboardHeight) + gap;
}

export function keyboardOverlapFromFrame(screenHeight: number, frame: KeyboardFrame): number {
  if (screenHeight <= 0 || frame.height <= 0) return 0;

  const docked = frame.screenY + frame.height >= screenHeight - 1;

  if (!docked) return 0;

  return Math.max(0, Math.min(screenHeight, screenHeight - frame.screenY));
}
