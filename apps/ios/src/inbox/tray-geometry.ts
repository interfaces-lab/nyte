export const TRAY_SLOT = 86;

const SEAM = 5;

/** While dragging, keep the current tab through small reversals at its edges. */
export function slotAt(x: number, count: number, preview?: number) {
  "worklet";
  if (
    preview !== undefined &&
    x >= preview * TRAY_SLOT - SEAM &&
    x < (preview + 1) * TRAY_SLOT + SEAM
  ) {
    return preview;
  }
  return Math.max(0, Math.min(count - 1, Math.floor(x / TRAY_SLOT)));
}

export function slotCenter(index: number) {
  "worklet";
  return (index + 0.5) * TRAY_SLOT;
}

export function trayMenuCenter(index: number, count: number, width: number) {
  return (width - count * TRAY_SLOT) / 2 + slotCenter(index);
}
