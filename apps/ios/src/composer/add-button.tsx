import { StyleSheet, View } from "react-native";
import {
  GestureDetector,
  useExclusiveGestures,
  usePanGesture,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, { cubicBezier, useReducedMotion } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { haptic } from "../ui/haptics.ts";
import { sizes, useTheme } from "../ui/theme.ts";
import { SymbolView } from "expo-symbols";
import { ADD } from "./composer-geometry.ts";
import { useComposerContext } from "./composer-context.ts";
import { HOLD_TRAY, findTile, trayAbove } from "./hold-tray-geometry.ts";

const TURN = { duration: 200, easing: cubicBezier(0.23, 1, 0.32, 1) } as const;

const HANDOVER = { scale: 1.6, duration: 150 } as const;

const TAP_AFTER_HOLD_MS = 220;

const ANY_TAP_MS = 60_000;

/**
 * The + inside the capsule. A tap opens the attachment surface out of it, and the + fades away
 * under the glass while it is up. Holding it fans recent photos out above the capsule, and the
 * finger can slide onto one and let go to choose it. Lifting anywhere else leaves the tray open.
 * While the tray is open the + is a ×, and a tap on it puts the tray away. The hold stays enabled
 * while the tray is open, since the finger that opened it is still down on this gesture.
 */
export function AddButton() {
  const theme = useTheme();
  const { attachments, card } = useComposerContext();
  const reduced = useReducedMotion();
  const tray = attachments.tray;
  const hold = tray.hold;
  const recent = attachments.recent;
  const photos =
    recent === undefined || recent.kind === "denied" || recent.kind === "undetermined"
      ? []
      : recent.photos;
  const tiles = photos.slice(0, HOLD_TRAY.maxTiles);
  const count = tiles.length;
  const surfaceShown = attachments.surface.shown;
  const handedOver = attachments.surface.open;
  const trayOpen = tray.phase === "open";
  const expanded = surfaceShown || trayOpen;
  const disabled = attachments.disabled && !expanded;
  const holdable = !attachments.disabled && !surfaceShown;
  const offersTray = holdable && !expanded;

  const press = () => {
    if (expanded) {
      attachments.dismiss();

      return;
    }

    haptic("selection");
    attachments.surface.show();
  };

  const choose = (index: number) => {
    const photo = tiles[index];

    if (photo !== undefined && attachments.mark(photo) === "none") {
      haptic("light");
      attachments.toggleRecent(photo);
    }
  };

  const showTray = () => {
    haptic("medium");
    tray.show();
  };

  const holdGesture = usePanGesture({
    enabled: holdable,
    activateAfterLongPress: HOLD_TRAY.holdMs,
    onBegin: () => {
      "worklet";

      hold.hovered.set(-1);
      scheduleOnRN(tray.press);
    },
    onActivate: () => {
      "worklet";

      if (hold.isOpen.get()) return;
      tray.fan();
      scheduleOnRN(tray.activate);
      scheduleOnRN(haptic, "medium");
    },
    onUpdate: (event) => {
      "worklet";

      if (count === 0) return;
      const hovered = findTile(event.absoluteX, event.absoluteY, count, trayAbove(count, card));

      if (hovered !== hold.hovered.get()) hold.hovered.set(hovered);
    },
    onFinalize: () => {
      "worklet";

      const hovered = hold.hovered.get();
      hold.hovered.set(-1);

      if (hold.isOpen.get() && hovered >= 0) scheduleOnRN(choose, hovered);
      scheduleOnRN(tray.release);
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

  return (
    <View style={frame.slot}>
      <GestureDetector gesture={gesture}>
        <Animated.View
          accessible
          accessibilityRole="button"
          accessibilityLabel={expanded ? "Close attachments" : "Add attachment"}
          accessibilityHint={offersTray ? "Hold to pick a recent photo" : undefined}
          accessibilityState={{ disabled, expanded }}
          accessibilityActions={
            offersTray ? [{ name: "recent", label: "Show recent photos" }] : undefined
          }
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === "recent" && offersTray) showTray();
          }}
          onAccessibilityTap={disabled ? undefined : press}
          style={frame.slot}
        >
          <Animated.View
            style={{
              opacity: handedOver ? 0 : 1,
              transform: [{ scale: handedOver && !reduced ? HANDOVER.scale : 1 }],
              transitionProperty: ["opacity", "transform"],
              transitionDuration: HANDOVER.duration,
              transitionTimingFunction: TURN.easing,
            }}
          >
            <Animated.View
              style={{
                transform: [{ rotate: `${String(trayOpen ? ADD.turn : 0)}deg` }],
                transitionProperty: "transform",
                transitionDuration: reduced ? 0 : TURN.duration,
                transitionTimingFunction: TURN.easing,
              }}
            >
              <SymbolView
                name="plus"
                size={ADD.glyph}
                weight="regular"
                tintColor={disabled ? theme.tertiaryLabel : theme.label}
              />
            </Animated.View>
          </Animated.View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const frame = StyleSheet.create({
  slot: {
    width: sizes.target,
    height: sizes.target,
    alignItems: "center",
    justifyContent: "center",
  },
});
