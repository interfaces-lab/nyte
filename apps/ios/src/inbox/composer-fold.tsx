import { createContext, use, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useWindowDimensions } from "react-native";
import {
  useAnimatedReaction,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useHomeBar } from "../settings/preferences.ts";
import { ACCESSIBILITY_FONT_SCALE } from "../ui/row.tsx";
import { sizes, space } from "../ui/theme.ts";

const SPRING = { duration: 340, dampingRatio: 0.86 } as const;
const SETTLED = 0.9;

export const BAR_BUTTON = sizes.target + space.tight;
export const BAR_GAP = space.control;

interface ComposerFold {
  readonly amount: SharedValue<number>;
  readonly folded: boolean;
  readonly width: number;
  readonly hold: (held: boolean) => void;
  readonly offerField: (focus: () => void) => () => void;
  readonly compose: () => void;
}

const ComposerFoldContext = createContext<ComposerFold | undefined>(undefined);

export function useComposerFold(): ComposerFold | undefined {
  return use(ComposerFoldContext);
}

export function ComposerFoldProvider({ width, children }: { width: number; children: ReactNode }) {
  const reduced = useReducedMotion();
  const large = useWindowDimensions().fontScale >= ACCESSIBILITY_FONT_SCALE;
  const field = useHomeBar().value === "field" && !large;
  const amount = useSharedValue(1);
  const focusField = useRef<() => void>(undefined);
  const [folded, setFolded] = useState(true);

  useAnimatedReaction(
    () => amount.get() > SETTLED,
    (now, before) => {
      if (before !== null && now !== before) scheduleOnRN(setFolded, now);
    },
  );

  const settle = (to: number) => amount.set(reduced ? to : withSpring(to, SPRING));

  return (
    <ComposerFoldContext
      value={{
        amount,
        folded,
        width: field ? width - (BAR_BUTTON + BAR_GAP) * 2 : BAR_BUTTON,
        hold: (held) => settle(held ? 0 : 1),
        offerField: (focus) => {
          focusField.current = focus;

          return () => {
            if (focusField.current === focus) focusField.current = undefined;
          };
        },
        compose: () => {
          settle(0);
          focusField.current?.();
        },
      }}
    >
      {children}
    </ComposerFoldContext>
  );
}
