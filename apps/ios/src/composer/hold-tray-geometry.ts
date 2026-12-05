import { Easing } from "react-native-reanimated";
import { space } from "../ui/theme.ts";
import { cardTop } from "./composer-geometry.ts";
import type { CardGeometry } from "./composer-geometry.ts";

export const HOLD_TRAY = {
  holdMs: 280,
  maxTiles: 4,
  maxTileSize: 80,
  tileGap: space.control,
  tileRadius: 16,
  trayInset: space.tight,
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
  settled: 0.001,
  dragResistance: 0.2,
  badge: 24,
  badgeRing: 2,
  badgeInset: 6,
  badgeMark: 11,
  selectedRing: 3,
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
 * The tray is one row of tiles above the capsule, which spans `width` from `left`. The row's
 * leading edge sits just inside the capsule's, and its bottom edge `bottom` points down the window.
 */
export function trayMetrics(
  count: number,
  capsule: { left: number; width: number },
  bottom: number,
): TrayMetrics {
  "worklet";

  const gaps = HOLD_TRAY.tileGap * (count - 1);
  const available = capsule.width - HOLD_TRAY.trayInset * 2 - gaps;
  const size = Math.min(available / Math.max(count, 1), HOLD_TRAY.maxTileSize);

  return {
    size,
    startX: capsule.left + HOLD_TRAY.trayInset,
    centerY: bottom - size / 2,
  };
}

/** The tray's metrics above `card` as it stands this frame, so the row rides the keyboard with it. */
export function trayAbove(count: number, card: CardGeometry): TrayMetrics {
  "worklet";

  return trayMetrics(count, card, cardTop(card) - HOLD_TRAY.trayOffset);
}

export function tileCenterX(index: number, tray: TrayMetrics): number {
  "worklet";

  return tray.startX + tray.size / 2 + index * (tray.size + HOLD_TRAY.tileGap);
}

/** The tile under the finger at (`fingerX`, `fingerY`) in the window, or -1 for none. */
export function findTile(
  fingerX: number,
  fingerY: number,
  count: number,
  tray: TrayMetrics,
): number {
  "worklet";

  if (Math.abs(fingerY - tray.centerY) > tray.size / 2 + HOLD_TRAY.hoverSlopY) return -1;
  const halfSpan = (tray.size + HOLD_TRAY.tileGap) / 2;

  for (let index = 0; index < count; index++) {
    if (Math.abs(fingerX - tileCenterX(index, tray)) <= halfSpan) return index;
  }

  return -1;
}

/** How far a spreading tile bows out of line: 0 at either end of the spread, 1 halfway. */
export function spreadPeak(move: number): number {
  "worklet";

  const spread = Math.min(Math.max(move, 0), 1);

  return 4 * spread * (1 - spread);
}
