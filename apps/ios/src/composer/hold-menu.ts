import { Easing } from "react-native-reanimated";
import { layout, space } from "../ui/theme.ts";

export const HOLD_MENU = {
  holdMs: 280,
  maxTiles: 4,
  maxTileSize: 80,
  tileGap: layout.controlGap,
  tileRadius: 16,
  trayInset: layout.gutter + space.hairline,
  trayOffset: 14,
  hoverSlopY: 18,
  stackOffset: 4,
  startScale: 0.3,
  startRotation: -10,
  rotationStep: 7,
  hoverScale: 1.1,
  stackScale: 0.8,
  dismissScale: 0.9,
  trailArc: 30,
  trailFade: 0.35,
  bandFade: 96,
  iconRotation: 45,
  settled: 0.001,
} as const;

export const HOLD_MOTION = {
  open: { duration: 420, dampingRatio: 0.95 },
  close: { duration: 520, dampingRatio: 1 },
  tileMove: { duration: 460, dampingRatio: 0.92 },
  tileLift: { duration: 420, dampingRatio: 0.9 },
  tileClose: { duration: 400, dampingRatio: 1 },
  hover: { duration: 240, dampingRatio: 0.9 },
  dock: { duration: 440, easing: Easing.bezier(0.22, 1, 0.36, 1) },
  spreadDelay: 40,
  openStagger: 20,
  collapseDelay: 70,
  closeStagger: 16,
} as const;

export interface TrayMetrics {
  readonly size: number;
  readonly startX: number;
  readonly centerY: number;
}

/**
 * The tray is one row of tiles, leading edge on the composer's, whose bottom edge sits `bottom`
 * points down the window.
 */
export function trayMetrics(count: number, windowWidth: number, bottom: number): TrayMetrics {
  "worklet";

  const gaps = HOLD_MENU.tileGap * (count - 1);
  const available = windowWidth - HOLD_MENU.trayInset * 2 - gaps;
  const size = Math.min(available / Math.max(count, 1), HOLD_MENU.maxTileSize);

  return {
    size,
    startX: HOLD_MENU.trayInset,
    centerY: bottom - size / 2,
  };
}

export function tileCenterX(index: number, tray: TrayMetrics): number {
  "worklet";

  return tray.startX + tray.size / 2 + index * (tray.size + HOLD_MENU.tileGap);
}

export function findTile(x: number, y: number, count: number, tray: TrayMetrics): number {
  "worklet";

  if (Math.abs(y - tray.centerY) > tray.size / 2 + HOLD_MENU.hoverSlopY) return -1;
  const halfSpan = (tray.size + HOLD_MENU.tileGap) / 2;

  for (let index = 0; index < count; index++) {
    if (Math.abs(x - tileCenterX(index, tray)) <= halfSpan) return index;
  }

  return -1;
}

export function spreadPeak(move: number): number {
  "worklet";

  const spread = Math.min(Math.max(move, 0), 1);

  return 4 * spread * (1 - spread);
}
