import { release } from "node:os";

/**
 * Where the traffic lights sit: the close light centred 25px in and 25 of the page's pixels down,
 * a pixel above the centre of the first card row (`--nyte-shell-card-inset` 8px down,
 * `--nyte-shell-header-height` 36px tall), where `titlebarStyles.head` centres the sidebar toggle.
 * The lights don't scale with the page, so only their distance down does.
 */
export function macOSTrafficLightPosition(
  zoomFactor: number,
  darwinRelease: string = release(),
): Electron.Point {
  const diameter = Number.parseFloat(darwinRelease) >= 25 ? 14 : 16;

  return {
    x: 25 - diameter / 2,
    y: Math.max(0, Math.round(25 * zoomFactor - diameter / 2)),
  };
}
