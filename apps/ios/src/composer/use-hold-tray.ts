import { useReducer } from "react";
import { useReducedMotion, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { crossfadeTiming } from "../ui/motion.ts";
import { HOLD_MOTION } from "./hold-tray-geometry.ts";
import { trayReducer } from "./hold-tray-state.ts";

/** What the tray's gestures drive on the UI thread, shared by the + and the tiles. */
export interface HoldState {
  /** 0 with the tiles on the +, 1 with them fanned out. */
  readonly open: SharedValue<number>;
  readonly isOpen: SharedValue<boolean>;
  /** The tile under the finger, or -1. */
  readonly hovered: SharedValue<number>;
  /** How far a swipe has pulled the row down. */
  readonly drag: SharedValue<number>;
}

/**
 * The hold tray's phase and motion. The + opens it with a hold; it then stays open through every
 * finger-up, and only `close` puts it away. `fan` is a worklet, so the hold gesture opens the tray
 * in the frame it fires, and `show` opens it without a hold, for VoiceOver.
 */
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

export type HoldTrayModel = ReturnType<typeof useHoldTray>;
