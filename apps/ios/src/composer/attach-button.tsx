import { useState } from "react";
import { StyleSheet, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { SymbolView } from "expo-symbols";
import type { RecentPhoto } from "../media/recent-photos.ts";
import { controls, useTheme } from "../ui/theme.ts";
import { COMPOSER, cardTop } from "./composer-geometry.ts";
import type { CardGeometry } from "./composer-geometry.ts";
import { HOLD_MENU, HOLD_MOTION, findTile, trayMetrics } from "./hold-menu.ts";
import { PhotoHoldMenu } from "./photo-hold-menu.tsx";

/**
 * The composer's +. A tap opens the attachment menu. Holding it fans recent photos out above the
 * composer; releasing on one attaches it and releasing anywhere else puts them away.
 */
export function AttachButton({
  photos,
  holdable,
  disabled,
  expanded,
  card,
  slot,
  landing,
  onPress,
  onPick,
  onDocked,
}: {
  photos: readonly RecentPhoto[];
  holdable: boolean;
  disabled: boolean;
  expanded: boolean;
  card: CardGeometry;
  slot: number;
  landing: boolean;
  onPress: () => void;
  onPick: (photo: RecentPhoto) => number;
  onDocked: (token: number) => void;
}) {
  const theme = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const [mounted, setMounted] = useState(false);
  const [docking, setDocking] = useState(false);
  const [bandTop, setBandTop] = useState(0);
  const tiles = photos.slice(0, HOLD_MENU.maxTiles);
  const count = tiles.length;
  const canHold = holdable && count > 0;

  const hold = {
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

  const isTouching = useSharedValue(false);
  const pickToken = useSharedValue(-1);
  const {
    anchorX,
    anchorY,
    trayBottom,
    open,
    isOpen,
    hovered,
    dockingIndex,
    dockSlot,
    dockProgress,
  } = hold;

  const mount = (top: number) => {
    setDocking(false);
    setBandTop(top);
    setMounted(true);
  };

  const pick = (index: number) => {
    const photo = tiles[index];

    if (photo === undefined) return;
    pickToken.set(onPick(photo));
    setDocking(true);
  };

  const docked = (token: number) => {
    if (token >= 0) onDocked(token);
  };

  const closeTray = () => {
    "worklet";

    isOpen.set(false);
    hovered.set(-1);
    open.set(
      withSpring(0, HOLD_MOTION.close, (finished) => {
        "worklet";

        if (finished && !isTouching.get()) scheduleOnRN(setMounted, false);
      }),
    );
  };

  const holdGesture = Gesture.Pan()
    .enabled(canHold)
    .activateAfterLongPress(HOLD_MENU.holdMs)
    .onBegin((event) => {
      anchorX.set(event.absoluteX - event.x + COMPOSER.hit / 2);
      anchorY.set(event.absoluteY - event.y + COMPOSER.hit / 2);
      trayBottom.set(cardTop(card) - HOLD_MENU.trayOffset);
      dockingIndex.set(-1);
      dockProgress.set(0);
      pickToken.set(-1);
      hovered.set(-1);
      isTouching.set(true);
      const tray = trayMetrics(count, windowWidth, trayBottom.get());
      scheduleOnRN(mount, tray.centerY - tray.size / 2 - HOLD_MENU.bandFade);
    })
    .onStart(() => {
      isOpen.set(true);
      open.set(withSpring(1, HOLD_MOTION.open));
    })
    .onUpdate((event) => {
      const tray = trayMetrics(count, windowWidth, trayBottom.get());
      const next = findTile(event.absoluteX, event.absoluteY, count, tray);

      if (next !== hovered.get()) hovered.set(next);
    })
    .onFinalize(() => {
      isTouching.set(false);
      const selected = hovered.get();

      if (isOpen.get() && selected >= 0) {
        dockingIndex.set(selected);
        dockSlot.set(slot);
        dockProgress.set(
          withTiming(1, HOLD_MOTION.dock, () => {
            "worklet";

            scheduleOnRN(docked, pickToken.get());
          }),
        );
        scheduleOnRN(pick, selected);
      }
      closeTray();
    });

  const tapGesture = Gesture.Tap()
    .enabled(!disabled)
    .maxDuration(canHold ? HOLD_MENU.holdMs + 220 : 60_000)
    .onEnd((_event, success) => {
      if (success) scheduleOnRN(onPress);
    });

  const iconStyle = useAnimatedStyle(() => ({
    opacity: open.get() > HOLD_MENU.settled ? 0 : 1,
    transform: [{ rotate: `${open.get() * HOLD_MENU.iconRotation}deg` }, { translateY: 2 }],
  }));

  return (
    <>
      <GestureDetector gesture={Gesture.Exclusive(holdGesture, tapGesture)}>
        <Animated.View
          accessible
          accessibilityRole="button"
          accessibilityLabel="Add attachment"
          accessibilityHint={canHold ? "Hold to pick a recent photo" : undefined}
          accessibilityState={{ disabled, expanded }}
          onAccessibilityTap={disabled ? undefined : onPress}
          style={[styles.button, disabled && !landing && styles.disabled]}
        >
          <Animated.View style={iconStyle}>
            <SymbolView
              name="plus"
              size={controls.icon}
              tintColor={theme.foreground}
              weight="regular"
            />
          </Animated.View>
        </Animated.View>
      </GestureDetector>
      <PhotoHoldMenu
        visible={mounted || (docking && landing)}
        bandTop={bandTop}
        photos={tiles}
        hold={hold}
        card={card}
      />
    </>
  );
}

const styles = StyleSheet.create({
  button: {
    width: controls.touchTarget,
    height: controls.touchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  disabled: { opacity: controls.disabledOpacity },
});
