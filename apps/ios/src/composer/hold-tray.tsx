import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native";
import {
  GestureDetector,
  useExclusiveGestures,
  usePanGesture,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  withSpring,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { haptic } from "../ui/haptics.ts";
import { useTheme } from "../ui/theme.ts";
import { useComposerContext } from "./composer-context.ts";
import { cardTop } from "./composer-geometry.ts";
import {
  HOLD_MOTION,
  HOLD_TRAY,
  findTile,
  tileCenterX,
  trayAbove,
  trayMetrics,
} from "./hold-tray-geometry.ts";
import { swipeDismisses, trayInteractive } from "./hold-tray-state.ts";
import { HoldTrayTile } from "./hold-tray-tile.tsx";

const BAND_OPACITY = 0.88;

const SWIPE_START = 10;

/**
 * The recent photos a held + fans out above the capsule, drawn in the capsule's window-sized
 * overlay. It stays open after the finger lifts. A tap on a tile puts that photo in the strip or
 * takes it back out, a swipe down on the row or a touch above it puts the tray away, and everything
 * else falls through: the band of paper behind the tiles takes no touches, so the transcript
 * scrolls under it and the field and Send below stay live.
 */
export function HoldTray() {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const { attachments, card } = useComposerContext();
  const tray = attachments.tray;
  const hold = tray.hold;
  const recent = attachments.recent;
  const photos = recent === undefined || recent.kind === "denied" ? [] : recent.photos;
  const tiles = photos.slice(0, HOLD_TRAY.maxTiles);
  const count = tiles.length;
  const interactive = trayInteractive(tray.phase);
  const size = trayMetrics(count, card, 0).size;
  const bandHeight = HOLD_TRAY.bandFade + size + HOLD_TRAY.trayOffset;
  const rowHeight = size + HOLD_TRAY.hoverSlopY * 2;

  const toggle = (index: number) => {
    const photo = tiles[index];

    if (photo === undefined) return;
    haptic("selection");
    const mark = attachments.mark(photo);

    if (mark === "none" && attachments.disabled) {
      AccessibilityInfo.announceForAccessibility("The message is full");

      return;
    }

    if (mark !== "none") {
      attachments.toggleRecent(photo);

      return;
    }

    const row = trayAbove(count, card);

    attachments.toggleRecent(photo, {
      x: tileCenterX(index, row) - row.size / 2,
      y: row.centerY - row.size / 2,
      width: row.size,
      height: row.size,
      radius: HOLD_TRAY.tileRadius,
    });
  };

  const close = () => tray.close();

  const tapGesture = useTapGesture({
    enabled: interactive,
    onDeactivate: (event) => {
      "worklet";

      if (event.canceled) return;
      const index = findTile(event.absoluteX, event.absoluteY, count, trayAbove(count, card));

      if (index >= 0) scheduleOnRN(toggle, index);
    },
  });

  const swipeGesture = usePanGesture({
    enabled: interactive,
    activeOffsetY: [-SWIPE_START, SWIPE_START],
    onUpdate: (event) => {
      "worklet";

      const pulled = event.translationY;
      hold.drag.set(pulled > 0 ? pulled : pulled * HOLD_TRAY.dragResistance);
    },
    onDeactivate: (event) => {
      "worklet";

      if (swipeDismisses(event.translationY, event.velocityY, size)) {
        scheduleOnRN(close);

        return;
      }

      hold.drag.set(
        reduced ? 0 : withSpring(0, { ...HOLD_MOTION.hover, velocity: event.velocityY }),
      );
    },
  });

  const gesture = useExclusiveGestures(swipeGesture, tapGesture);

  const bandStyle = useAnimatedStyle(() => ({
    top: cardTop(card) - bandHeight,
    opacity: interpolate(hold.open.get(), [0.15, 1], [0, 1], Extrapolation.CLAMP),
  }));

  const outsideStyle = useAnimatedStyle(() => ({ height: cardTop(card) - bandHeight }));

  const rowStyle = useAnimatedStyle(() => ({
    top: trayAbove(count, card).centerY - rowHeight / 2,
  }));

  if (tray.phase === "hidden" || count === 0) return null;

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill} onAccessibilityEscape={close}>
      {interactive ? (
        <Animated.View style={[frame.outside, outsideStyle]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close recent photos"
            onPressIn={close}
            onPress={close}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      ) : null}
      <Animated.View pointerEvents="none" style={[frame.band, { height: bandHeight }, bandStyle]}>
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id="hold-band" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={theme.paper} stopOpacity={0} />
              <Stop
                offset={HOLD_TRAY.bandFade / bandHeight}
                stopColor={theme.paper}
                stopOpacity={BAND_OPACITY}
              />
              <Stop offset="1" stopColor={theme.paper} stopOpacity={BAND_OPACITY} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#hold-band)" />
        </Svg>
      </Animated.View>
      <GestureDetector gesture={gesture}>
        <Animated.View
          pointerEvents={interactive ? "auto" : "none"}
          style={[frame.row, { left: card.left, width: card.width, height: rowHeight }, rowStyle]}
        />
      </GestureDetector>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {tiles
          .map((photo, index) => (
            <HoldTrayTile
              key={photo.id}
              photo={photo}
              index={index}
              count={count}
              hold={hold}
              card={card}
              selected={attachments.mark(photo) !== "none"}
              interactive={interactive}
              disabled={attachments.disabled}
              onToggle={() => toggle(index)}
            />
          ))
          .reverse()}
      </View>
    </View>
  );
}

const frame = StyleSheet.create({
  outside: { position: "absolute", top: 0, start: 0, end: 0 },
  band: { position: "absolute", start: 0, end: 0 },
  row: { position: "absolute" },
});
