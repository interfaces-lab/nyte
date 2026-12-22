import { useState } from "react";
import { useWindowDimensions } from "react-native";
import { Easing, useDerivedValue, useSharedValue } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { dockBottomFromWindow } from "../ui/keyboard-math.ts";
import { useKeyboardHeight } from "../ui/keyboard.tsx";
import { useScreenInsets } from "../ui/layout.tsx";
import { space, sizes, typeScale } from "../ui/theme.ts";

export const CAPSULE = {
  inset: space.glyphLabel,
  gap: space.tight,
  maxLines: 6,
} as const;

export const INITIAL_DOCK_HEIGHT = sizes.target + space.control * 2;

export const ADD = { circle: 36, glyph: 22, turn: 45 } as const;

export const FIELD = {
  textBlock: (sizes.target - typeScale.body.lineHeight) / 2,
  inline: (sizes.target - ADD.circle) / 2,
  trailingDisc: 36,
  arrow: 16,
  stopMark: 12,
} as const;

export const OPEN = {
  spring: { duration: 320, dampingRatio: 0.9 },
  pressedScale: 1.015,
  press: { duration: 140, easing: Easing.out(Easing.cubic) },
  optionsFrom: 0.35,
  touchMs: 600,
} as const;

export const STRIP = {
  thumb: 56,
  gap: 10,
  inset: space.slot,
  bottom: 6,
  radius: 12,
  timing: { duration: 340, easing: Easing.out(Easing.cubic) },
} as const;

export interface CardGeometry {
  readonly left: number;
  readonly width: number;
  readonly windowWidth: number;
  readonly windowHeight: number;
  readonly dock: SharedValue<number>;
  readonly strip: SharedValue<number>;
  readonly body: SharedValue<number>;
}

function capsuleFrame(windowWidth: number): { left: number; width: number } {
  return { left: space.gutter, width: windowWidth - space.gutter * 2 };
}

export function cardTop(card: CardGeometry): number {
  "worklet";

  return card.windowHeight - card.dock.get() - card.strip.get() - card.body.get();
}

function stripColumns(width: number): number {
  "worklet";

  return Math.max(Math.floor((width - STRIP.inset * 2 + STRIP.gap) / (STRIP.thumb + STRIP.gap)), 1);
}

export function slotOrigin(card: CardGeometry, index: number): { x: number; y: number } {
  "worklet";

  const columns = stripColumns(card.width);

  return {
    x: card.left + STRIP.inset + (index % columns) * (STRIP.thumb + STRIP.gap),
    y: cardTop(card) + STRIP.inset + Math.floor(index / columns) * (STRIP.thumb + STRIP.gap),
  };
}

export function addCenter(card: CardGeometry): { x: number; y: number } {
  "worklet";

  return {
    x: card.left + CAPSULE.inset + sizes.target / 2,
    y: card.windowHeight - card.dock.get() - sizes.target / 2,
  };
}

export function useCapsuleGeometry(keyboardEnabled = true) {
  const keyboardHeight = useKeyboardHeight();
  const insets = useScreenInsets();
  const windowBottomInset = insets.bottom;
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
