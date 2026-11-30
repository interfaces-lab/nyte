import { Easing } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";

export const COMPOSER = {
  height: 48,
  hit: 44,
  fontSize: 17,
} as const;

export const MORPH_SPRING = { duration: 480, dampingRatio: 0.86 } as const;

export const STRIP = {
  thumb: 68,
  gap: 10,
  inset: 14,
  bottom: 12,
  radius: 14,
  timing: { duration: 340, easing: Easing.out(Easing.cubic) },
} as const;

/**
 * Where the composer's glass card sits in the window. The card's bottom edge follows the keyboard,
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
