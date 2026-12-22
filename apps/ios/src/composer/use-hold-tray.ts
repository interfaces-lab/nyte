import { useReducer } from "react";
import { useReducedMotion, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { crossfadeTiming } from "../ui/motion.ts";
import { HOLD_MOTION } from "./hold-tray-geometry.ts";
import { trayReducer } from "./hold-tray-state.ts";

export interface HoldState {
  readonly open: SharedValue<number>;
  readonly isOpen: SharedValue<boolean>;
  readonly hovered: SharedValue<number>;
  readonly drag: SharedValue<number>;
}

export function useHoldTray() {
  const reduced = useReducedMotion();
  const [phase, dispatch] = useReducer(trayReducer, "hidden");
  const open = useSharedValue(0);
  const isOpen = useSharedValue(false);
  const hovered = useSharedValue(-1);
  const drag = useSharedValue(0);
  const hold: HoldState = { open, isOpen, hovered, drag };

  const settle = () => dispatch("settle");

  const fan = () => {
    "worklet";

    isOpen.set(true);
    drag.set(0);
    open.set(reduced ? withTiming(1, crossfadeTiming) : withSpring(1, HOLD_MOTION.open));
  };

  return {
    phase,
    hold,
    fan,
    press: () => dispatch("press"),
    activate: () => dispatch("activate"),
    release: () => dispatch("release"),
    show: () => {
      dispatch("show");
      fan();
    },
    close: () => {
      dispatch("dismiss");
      isOpen.set(false);
      hovered.set(-1);
      drag.set(reduced ? 0 : withSpring(0, HOLD_MOTION.close));
      const closed = (finished?: boolean) => {
        "worklet";

        if (finished === true) scheduleOnRN(settle);
      };

      open.set(
        reduced ? withTiming(0, crossfadeTiming, closed) : withSpring(0, HOLD_MOTION.close, closed),
      );
    },
  };
}
