import { release } from "node:os";

const CARD_INSET = 8;

const HEADER_HEIGHT = 36;

const LEADING_TRACK = 40;

/**
 * Where the traffic lights sit: centred on the window's first card row, which starts
 * `--nyte-shell-card-inset` (8px) down and is `--nyte-shell-header-height` (36px) tall.
 */
export function macOSTrafficLightPosition(
  zoomFactor: number,
  darwinRelease: string = release(),
): Electron.Point {
  const diameter = Number.parseFloat(darwinRelease) >= 25 ? 14 : 16;

  return {
    x: Math.floor((LEADING_TRACK - diameter) / 2) + 1,
    y: Math.max(0, Math.round((CARD_INSET + HEADER_HEIGHT / 2) * zoomFactor - diameter / 2)),
  };
}
