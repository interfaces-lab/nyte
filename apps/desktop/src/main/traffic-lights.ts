import { release } from "node:os";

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
