import { Easing } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { layout, space } from "../ui/theme.ts";

export const COMPOSER = {
  height: layout.target,
  hit: layout.target,
  maxLines: 6,
} as const;

export const FIELD = {
  left: layout.gutter + layout.target + layout.controlGap,
  inset: space.gutter,
  textBlock: 11,
  trailingDisc: 32,
  arrow: 16,
  stopMark: 12,
} as const;

export const MORPH_SPRING = { duration: 480, dampingRatio: 0.86 } as const;

export const STRIP = {
  thumb: 56,
  gap: 10,
  inset: space.slot,
  bottom: 6,
  radius: 12,
  timing: { duration: 340, easing: Easing.out(Easing.cubic) },
} as const;

/**
 * Where the composer's field sits in the window. The field's bottom edge follows the keyboard,
 * and its height is the attachment strip's animated height plus the input body.
 */
export interface CardGeometry {
  readonly left: number;
  readonly width: number;
  readonly windowHeight: number;
  readonly dock: SharedValue<number>;
  readonly strip: SharedValue<number>;
  readonly body: SharedValue<number>;
}

export function fieldFrame(windowWidth: number): { left: number; width: number } {
  return { left: FIELD.left, width: windowWidth - FIELD.left - layout.gutter };
}

export function cardTop(card: CardGeometry): number {
  "worklet";

  return card.windowHeight - card.dock.get() - card.strip.get() - card.body.get();
}

export function slotOrigin(card: CardGeometry, index: number): { x: number; y: number } {
  "worklet";

  return {
    x: card.left + STRIP.inset + index * (STRIP.thumb + STRIP.gap),
    y: cardTop(card) + STRIP.inset,
  };
}
