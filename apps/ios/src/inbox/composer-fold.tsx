import { createContext, use, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  useAnimatedReaction,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { sizes, space } from "../ui/theme.ts";

const SPRING = { duration: 340, dampingRatio: 0.86 } as const;
const SETTLED = 0.9;

export const BAR_BUTTON = sizes.target + space.tight;

export const BAR_INSET = space.turn + space.tight - space.gutter;

interface ComposerFold {
  readonly amount: SharedValue<number>;
  readonly folded: boolean;
  readonly hold: (held: boolean) => void;
  readonly offerField: (focus: () => void) => () => void;
  readonly compose: () => void;
}

const ComposerFoldContext = createContext<ComposerFold | undefined>(undefined);

export function useComposerFold(): ComposerFold | undefined {
  return use(ComposerFoldContext);
}

export function ComposerFoldProvider({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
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
