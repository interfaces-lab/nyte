import { useState } from "react";
import { useWindowDimensions } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { Easing, useDerivedValue, useSharedValue } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useWindowBottomInset } from "../ui/layout.tsx";
import { space, sizes, typeScale } from "../ui/theme.ts";

/** The capsule keeps one 44pt input row and grows upward while composing. */
export const CAPSULE = {
  padding: 0,
  gap: space.tight,
  maxLines: 6,
} as const;

/** The + inside the capsule: a plain circle in a 44pt slot, and its glyph. */
export const ADD = { circle: 34, glyph: 24, turn: 45 } as const;

export const FIELD = {
  textBlock: (sizes.target - typeScale.body.lineHeight) / 2,
  /** The inset for the model row above the input. */
  inline: space.slot - CAPSULE.padding,
  trailingDisc: 34,
  arrow: 16,
  stopMark: 12,
} as const;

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
  readonly windowWidth: number;
  readonly windowHeight: number;
  readonly dock: SharedValue<number>;
  readonly strip: SharedValue<number>;
  readonly body: SharedValue<number>;
}

/** The capsule spans the screen between its gutters until its layout says where it really is. */
export function capsuleFrame(windowWidth: number): { left: number; width: number } {
  return { left: space.turn, width: windowWidth - space.turn * 2 };
}

/** The top of the capsule's own content, the strip and the input body, down the window. */
export function cardTop(card: CardGeometry): number {
  "worklet";

  return card.windowHeight - card.dock.get() - card.strip.get() - card.body.get();
}

/** How many thumbnails fit across a strip in a capsule `width` wide before it wraps. */
export function stripColumns(width: number): number {
  "worklet";

  return Math.max(Math.floor((width - STRIP.inset * 2 + STRIP.gap) / (STRIP.thumb + STRIP.gap)), 1);
}

/** Where the strip's thumbnail `index` sits in the window. The strip wraps, photos first. */
export function slotOrigin(card: CardGeometry, index: number): { x: number; y: number } {
  "worklet";

  const columns = stripColumns(card.width);

  return {
    x: card.left + STRIP.inset + (index % columns) * (STRIP.thumb + STRIP.gap),
    y: cardTop(card) + STRIP.inset + Math.floor(index / columns) * (STRIP.thumb + STRIP.gap),
  };
}

/** The centre of the + in the window: the leading slot on the capsule's bottom line. */
export function addCenter(card: CardGeometry): { x: number; y: number } {
  "worklet";

  return {
    x: card.left + CAPSULE.padding + sizes.target / 2,
    y: card.windowHeight - card.dock.get() - CAPSULE.padding - sizes.target / 2,
  };
}

/**
 * The capsule's place in the window as the keyboard moves, measured from its layout, for what
 * docks onto it: the attachment surface that opens from its +, the flying photo, the
 * hold tray and the suggestions. The composer always keeps clear of the home indicator, and its
 * dock stops that far short of the keyboard, so the composer's height doesn't change as the
 * keyboard moves. `placeCapsule` records where the capsule sits across the window, which a split
 * view or a wide screen changes.
 */
export function useCapsuleGeometry() {
  const keyboard = useReanimatedKeyboardAnimation();
  const insets = useSafeAreaInsets();
  const windowBottomInset = useWindowBottomInset();
  const screen = useWindowDimensions();
  const [measured, setMeasured] = useState<{ left: number; width: number }>();
  const strip = useSharedValue(0);
  const body = useSharedValue(0);
  const notes = useSharedValue(0);

  const dock = useDerivedValue(
    () =>
      Math.max(
        windowBottomInset,
        -keyboard.height.get() + windowBottomInset * (1 - keyboard.progress.get()),
      ) + space.control,
  );

  const card: CardGeometry = {
    ...(measured ?? capsuleFrame(screen.width)),
    windowWidth: screen.width,
    windowHeight: screen.height,
    dock,
    strip,
    body,
  };

  const composerHeight = useDerivedValue(
    () => strip.get() + body.get() + notes.get() + space.control,
  );

  return {
    card,
    notes,
    composerHeight,
    homeIndicatorPadding: { paddingBottom: insets.bottom },
    placeCapsule: (left: number, width: number) =>
      setMeasured((current) =>
        current?.left === left && current.width === width ? current : { left, width },
      ),
  };
}
