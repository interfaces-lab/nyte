import { useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import {
  GestureDetector,
  useExclusiveGestures,
  usePanGesture,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, {
  cubicBezier,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { haptic } from "../ui/haptics.ts";
import { crossfadeTiming } from "../ui/motion.ts";
import { sizes } from "../ui/theme.ts";
import { AddCircle, PlusGlyph } from "./add-circle.tsx";
import { ADD, cardTop } from "./composer-geometry.ts";
import { useComposerContext } from "./composer-context.ts";
import { HOLD_MOTION, HOLD_TRAY, findTile, trayMetrics } from "./hold-tray-geometry.ts";
import { HoldTray } from "./hold-tray.tsx";
import type { HoldState } from "./hold-tray-tile.tsx";

const TURN = { duration: 200, easing: cubicBezier(0.23, 1, 0.32, 1) } as const;

const TAP_AFTER_HOLD_MS = 220;

const ANY_TAP_MS = 60_000;

type Tray =
  | { readonly kind: "hidden" }
  | { readonly kind: "open" | "docking"; readonly bandTop: number };

/**
 * The + inside the capsule. A tap opens the attachment popover, which turns the + into a ×.
 * Holding it fans recent photos out above the capsule; releasing on one attaches it, and releasing
 * anywhere else puts them away.
 */
export function AddButton() {
  const { attachments, card } = useComposerContext();
  const reduced = useReducedMotion();
  const windowWidth = useWindowDimensions().width;
  const [tray, setTray] = useState<Tray>({ kind: "hidden" });
  const recent = attachments.recent;
  const photos = recent === undefined || recent.kind === "denied" ? [] : recent.photos;
  const tiles = photos.slice(0, HOLD_TRAY.maxTiles);
  const expanded = attachments.popover.shown;
  const disabled = attachments.disabled;
  const holdable = !disabled && !expanded && tiles.length > 0;
  const muted = disabled && !attachments.landing.active;
  const hold = useHoldState();
  const touching = useSharedValue(false);
  const pickToken = useSharedValue(-1);

  const openTray = (bandTop: number) => setTray({ kind: "open", bandTop });

  const hideTray = () =>
    setTray((current) => (current.kind === "open" ? { kind: "hidden" } : current));

  const pick = (index: number) => {
    const photo = tiles[index];

    if (photo === undefined) return;
    pickToken.set(attachments.pickRecent(photo));
    setTray((current) => (current.kind === "hidden" ? current : { ...current, kind: "docking" }));
  };

  const docked = (token: number) => {
    if (token < 0) return;
    haptic("light");
    attachments.landing.arrive(token);
  };

  const press = () => {
    if (!expanded) haptic("selection");
    attachments.popover.show();
  };

  const closeTray = () => {
    "worklet";

    hold.isOpen.set(false);
    hold.hovered.set(-1);
    const closed = (finished?: boolean) => {
      "worklet";

      if (finished === true && !touching.get()) scheduleOnRN(hideTray);
    };

    hold.open.set(
      reduced ? withTiming(0, crossfadeTiming, closed) : withSpring(0, HOLD_MOTION.close, closed),
    );
  };

  const holdGesture = usePanGesture({
    enabled: holdable,
    activateAfterLongPress: HOLD_TRAY.holdMs,
    onBegin: (event) => {
      "worklet";

      hold.anchorX.set(event.absoluteX - event.x + sizes.target / 2);
      hold.anchorY.set(event.absoluteY - event.y + sizes.target / 2);
      hold.trayBottom.set(cardTop(card) - HOLD_TRAY.trayOffset);
      hold.dockingIndex.set(-1);
      hold.dockProgress.set(0);
      hold.hovered.set(-1);
      pickToken.set(-1);
      touching.set(true);
      const metrics = trayMetrics(tiles.length, windowWidth, hold.trayBottom.get());
      scheduleOnRN(openTray, metrics.centerY - metrics.size / 2 - HOLD_TRAY.bandFade);
    },
    onActivate: () => {
      "worklet";

      hold.isOpen.set(true);
      hold.open.set(reduced ? withTiming(1, crossfadeTiming) : withSpring(1, HOLD_MOTION.open));
      scheduleOnRN(haptic, "medium");
    },
    onUpdate: (event) => {
      "worklet";

      const metrics = trayMetrics(tiles.length, windowWidth, hold.trayBottom.get());
      const hovered = findTile(event.absoluteX, event.absoluteY, tiles.length, metrics);

      if (hovered !== hold.hovered.get()) hold.hovered.set(hovered);
    },
    onFinalize: () => {
      "worklet";

      touching.set(false);
      const picked = hold.hovered.get();

      if (hold.isOpen.get() && picked >= 0) {
        hold.dockingIndex.set(picked);
        hold.dockSlot.set(attachments.photos.length);
        hold.dockProgress.set(
          withTiming(1, reduced ? crossfadeTiming : HOLD_MOTION.dock, () => {
            "worklet";

            scheduleOnRN(docked, pickToken.get());
          }),
        );
        scheduleOnRN(pick, picked);
      }

      closeTray();
    },
  });

  const tapGesture = useTapGesture({
    enabled: !disabled,
    maxDuration: holdable ? HOLD_TRAY.holdMs + TAP_AFTER_HOLD_MS : ANY_TAP_MS,
    onDeactivate: (event) => {
      "worklet";

      if (!event.canceled) scheduleOnRN(press);
    },
  });

  const gesture = useExclusiveGestures(holdGesture, tapGesture);

  const heldStyle = useAnimatedStyle(() => {
    const open = reduced ? Math.round(hold.open.get()) : hold.open.get();

    return {
      opacity: hold.open.get() > HOLD_TRAY.settled ? 0 : 1,
      transform: [{ rotate: `${String(open * ADD.turn)}deg` }],
    };
  });

  return (
    <View style={frame.slot}>
      <GestureDetector gesture={gesture}>
        <Animated.View
          accessible
          accessibilityRole="button"
          accessibilityLabel="Add attachment"
          accessibilityHint={holdable ? "Hold to pick a recent photo" : undefined}
          accessibilityState={{ disabled, expanded }}
          onAccessibilityTap={disabled ? undefined : press}
          style={frame.slot}
        >
          <AddCircle>
            <Animated.View
              style={{
                transform: [{ rotate: `${String(expanded ? ADD.turn : 0)}deg` }],
                transitionProperty: "transform",
                transitionDuration: reduced ? 0 : TURN.duration,
                transitionTimingFunction: TURN.easing,
              }}
            >
              <Animated.View style={heldStyle}>
                <PlusGlyph muted={muted} />
              </Animated.View>
            </Animated.View>
          </AddCircle>
        </Animated.View>
      </GestureDetector>
      <HoldTray
        visible={tray.kind === "open" || (tray.kind === "docking" && attachments.landing.active)}
        bandTop={tray.kind === "hidden" ? 0 : tray.bandTop}
        photos={tiles}
        hold={hold}
        card={card}
      />
    </View>
  );
}

function useHoldState(): HoldState {
  return {
    anchorX: useSharedValue(0),
    anchorY: useSharedValue(0),
    trayBottom: useSharedValue(0),
    open: useSharedValue(0),
    isOpen: useSharedValue(false),
    hovered: useSharedValue(-1),
    dockingIndex: useSharedValue(-1),
    dockSlot: useSharedValue(0),
    dockProgress: useSharedValue(0),
  };
}

const frame = StyleSheet.create({
  slot: {
    width: sizes.target,
    height: sizes.target,
    alignItems: "center",
    justifyContent: "center",
  },
});
