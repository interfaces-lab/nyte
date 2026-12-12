import { useState } from "react";
import { useWindowDimensions } from "react-native";
import { Easing, useDerivedValue, useSharedValue } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { dockBottomFromWindow } from "../ui/keyboard-math.ts";
import { useKeyboardHeight } from "../ui/keyboard.tsx";
import { useScreenInsets } from "../ui/layout.tsx";
import { space, sizes, typeScale } from "../ui/theme.ts";

/** The capsule keeps a roomy 44pt input row inside 6pt inner padding and grows upward while composing. */
export const CAPSULE = {
  inset: space.glyphLabel,
  gap: space.tight,
  maxLines: 6,
} as const;

/** The resting height of the single-row composer dock (`44pt` row + `16pt` Bar). */
export const INITIAL_DOCK_HEIGHT = sizes.target + space.control * 2;

/** The + inside the capsule: a rounded circular button in a 44pt slot, and its glyph. */
export const ADD = { circle: 36, glyph: 22, turn: 45 } as const;

export const FIELD = {
  textBlock: (sizes.target - typeScale.body.lineHeight) / 2,
  /** Aligns the options row leading edge optically with the rounded + button. */
  inline: (sizes.target - ADD.circle) / 2,
  trailingDisc: 36,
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
    x: card.left + CAPSULE.inset + sizes.target / 2,
    y: card.windowHeight - card.dock.get() - sizes.target / 2,
  };
}

/**
 * The capsule's place in the window as the keyboard moves, measured from its layout, for what
 * docks onto it: the attachment surface that opens from its +, the flying photo, the
 * hold tray and the suggestions. Driven by the shared clamped keyboard height so overlay geometry
 * matches `KeyboardDock` identically across software, hardware, floating, and interactive states.
 */
export function useCapsuleGeometry(keyboardEnabled = true) {
  const keyboardHeight = useKeyboardHeight();
  const insets = useScreenInsets();
  const windowBottomInset = insets.keyboardOffset;
  const screen = useWindowDimensions();
  const [measured, setMeasured] = useState<{ left: number; width: number }>();
  const strip = useSharedValue(0);
  const body = useSharedValue<number>(sizes.target);
  const notes = useSharedValue(0);

  const dock = useDerivedValue(() =>
    dockBottomFromWindow(
      keyboardEnabled ? keyboardHeight.get() : 0,
      windowBottomInset,
      space.control,
    ),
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
    placeCapsule: (left: number, width: number) =>
      setMeasured((current) =>
        current?.left === left && current.width === width ? current : { left, width },
      ),
  };
}
