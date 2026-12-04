import { useWindowDimensions } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { Easing, useDerivedValue, useSharedValue } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { space, sizes, typeScale } from "../ui/theme.ts";

/** The glass capsule: its padding around the + slot, the field and the trailing slot. */
export const CAPSULE = {
  padding: 2,
  gap: space.tight,
  maxLines: 6,
} as const;

/** The + inside the capsule: a plain circle in a 44pt slot, and its glyph. */
export const ADD = { circle: 36, glyph: 18, turn: 45 } as const;

export const FIELD = {
  textBlock: (sizes.target - typeScale.body.lineHeight) / 2,
  trailingDisc: 32,
  arrow: 16,
  stopMark: 12,
} as const;

export const MORPH_SPRING = { duration: 480, dampingRatio: 0.86 } as const;

/** The staged photos at the top of the capsule, measured from the capsule's edge. */
export const STRIP = {
  thumb: 56,
  gap: 10,
  inset: space.slot,
  bottom: 6,
  radius: 12,
  timing: { duration: 340, easing: Easing.out(Easing.cubic) },
} as const;

/**
 * Where the composer's capsule sits in the window. Its bottom edge follows the keyboard, and its
 * height is the photo strip's animated height plus the input body.
 */
export interface CardGeometry {
  readonly left: number;
  readonly width: number;
  readonly windowHeight: number;
  readonly dock: SharedValue<number>;
  readonly strip: SharedValue<number>;
  readonly body: SharedValue<number>;
}

/** The capsule spans the screen between its gutters. */
export function capsuleFrame(windowWidth: number): { left: number; width: number } {
  return { left: space.gutter, width: windowWidth - space.gutter * 2 };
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

/**
 * The capsule's place in the window as the keyboard moves and the capsule grows, measured from
 * its layout, for the overlays that dock onto it: the popover, the flying photo, the hold tray and
 * the suggestions. The composer always keeps clear of the home indicator, and its dock stops that
 * far short of the keyboard, so the composer's height doesn't change as the keyboard moves.
 */
export function useCapsuleGeometry() {
  const keyboard = useReanimatedKeyboardAnimation();
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
  const strip = useSharedValue(0);
  const body = useSharedValue(0);
  const notes = useSharedValue(0);

  const dock = useDerivedValue(
    () => -keyboard.height.get() + insets.bottom * (1 - keyboard.progress.get()) + space.control,
  );

  const card: CardGeometry = {
    ...capsuleFrame(screen.width),
    windowHeight: screen.height,
    dock,
    strip,
    body,
  };

  const composerHeight = useDerivedValue(
    () => strip.get() + body.get() + notes.get() + space.control,
  );

  return { card, notes, composerHeight, homeIndicatorPadding: { paddingBottom: insets.bottom } };
}
