import { release } from "node:os";

export const TITLEBAR_HEIGHT = 40;

export function macOSTrafficLightPosition(
  zoomFactor: number,
  darwinRelease: string = release(),
): Electron.Point {
  const diameter = Number.parseFloat(darwinRelease) >= 25 ? 14 : 16;

  return {
    x: Math.floor((TITLEBAR_HEIGHT - diameter) / 2) + 1,
    y: Math.max(0, Math.round((TITLEBAR_HEIGHT * zoomFactor - diameter) / 2)),
  };
}
