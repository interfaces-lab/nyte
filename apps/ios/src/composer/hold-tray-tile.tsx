import { Image, StyleSheet } from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import type { RecentPhoto } from "../media/recent-photos.ts";
import { useTheme } from "../ui/theme.ts";
import { STRIP, slotOrigin } from "./composer-geometry.ts";
import type { CardGeometry } from "./composer-geometry.ts";
import {
  HOLD_MOTION,
  HOLD_TRAY,
  spreadPeak,
  tileCenterX,
  trayMetrics,
} from "./hold-tray-geometry.ts";

/** What the + button's hold gesture drives, shared with the tray it opens. */
export interface HoldState {
  readonly anchorX: SharedValue<number>;
  readonly anchorY: SharedValue<number>;
  readonly trayBottom: SharedValue<number>;
  readonly open: SharedValue<number>;
  readonly isOpen: SharedValue<boolean>;
  readonly hovered: SharedValue<number>;
  readonly dockingIndex: SharedValue<number>;
  readonly dockSlot: SharedValue<number>;
  readonly dockProgress: SharedValue<number>;
}

/**
 * One recent photo in the hold tray. It lifts off the + and spreads into its place in the row,
 * grows under the finger, and a picked tile docks into its strip slot. Under Reduce Motion the
 * tiles fade in place instead.
 */
export function HoldTrayTile({
  photo,
  index,
  count,
  windowWidth,
  hold,
  card,
}: {
  photo: RecentPhoto;
  index: number;
  count: number;
  windowWidth: number;
  hold: HoldState;
  card: CardGeometry;
}) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const lift = useSharedValue(0);
  const move = useSharedValue(0);
  const hover = useSharedValue(0);
  const depth = count > 1 ? index / (count - 1) : 0;
  const size = trayMetrics(count, windowWidth, 0).size;
  const dockScale = STRIP.thumb / size;

  useAnimatedReaction(
    () => hold.isOpen.get(),
    (opened, previous) => {
      if (opened === previous || (!opened && previous === null)) return;

      if (reduced) {
        if (opened) {
          lift.set(1);
          move.set(1);
        }

        return;
      }

      if (opened) {
        lift.set(0);
        move.set(0);
        lift.set(withSpring(1, HOLD_MOTION.tileLift));
        move.set(
          withDelay(
            HOLD_MOTION.spreadDelay + index * HOLD_MOTION.openStagger,
            withSpring(1, HOLD_MOTION.tileMove),
          ),
        );

        return;
      }

      if (hold.dockingIndex.get() >= 0) return;
      move.set(
        withDelay(
          (count - 1 - index) * HOLD_MOTION.closeStagger,
          withSpring(0, HOLD_MOTION.tileClose),
        ),
      );
      lift.set(withDelay(HOLD_MOTION.collapseDelay, withSpring(0, HOLD_MOTION.tileClose)));
    },
  );

  useAnimatedReaction(
    () => hold.hovered.get() === index,
    (hovering, previous) => {
      if (hovering !== previous) hover.set(withSpring(hovering ? 1 : 0, HOLD_MOTION.hover));
    },
  );

  const tileStyle = useAnimatedStyle(() => {
    const tray = trayMetrics(count, windowWidth, hold.trayBottom.get());
    const spread = Math.min(Math.max(move.get(), 0), 1);
    const stackX = hold.anchorX.get() + index * HOLD_TRAY.stackOffset;
    const arc = HOLD_TRAY.trailArc * depth * spreadPeak(move.get());
    const centerX = stackX + (tileCenterX(index, tray) - stackX) * move.get();

    const centerY =
      hold.anchorY.get() +
      (tray.centerY - hold.anchorY.get()) * lift.get() -
      index * HOLD_TRAY.stackOffset * (1 - spread) -
      arc;

    const scale =
      (HOLD_TRAY.startScale +
        (HOLD_TRAY.stackScale - HOLD_TRAY.startScale) * lift.get() +
        (1 - HOLD_TRAY.stackScale) * move.get()) *
      (1 + (HOLD_TRAY.hoverScale - 1) * hover.get());

    const rotation = (HOLD_TRAY.startRotation + index * HOLD_TRAY.rotationStep) * (1 - spread);
    const trailFade = 1 - HOLD_TRAY.trailFade * depth * spreadPeak(move.get());
    const docking = hold.dockingIndex.get();
    const at = [{ translateX: centerX - size / 2 }, { translateY: centerY - size / 2 }];

    if (reduced) {
      const fade = interpolate(hold.open.get(), [0, 1], [0, 1], Extrapolation.CLAMP);

      return {
        opacity: docking === index ? 1 - hold.dockProgress.get() : fade,
        transform: [...at, { scale }],
      };
    }

    if (docking === index) {
      const docked = hold.dockProgress.get();
      const slot = slotOrigin(card, hold.dockSlot.get());
      const slotX = slot.x + STRIP.thumb / 2;
      const slotY = slot.y + STRIP.thumb / 2;

      return {
        opacity: 1,
        transform: [
          { translateX: interpolate(docked, [0, 1], [centerX, slotX]) - size / 2 },
          { translateY: interpolate(docked, [0, 1], [centerY, slotY]) - size / 2 },
          { rotate: `${String(interpolate(docked, [0, 1], [rotation, 0]))}deg` },
          { scale: interpolate(docked, [0, 1], [scale, dockScale]) },
        ],
      };
    }

    if (docking >= 0) {
      const shown = interpolate(hold.open.get(), [0.25, 1], [0, 1], Extrapolation.CLAMP);
      const shrink = interpolate(
        hold.open.get(),
        [0, 1],
        [HOLD_TRAY.dismissScale, 1],
        Extrapolation.CLAMP,
      );

      return {
        opacity: trailFade * shown,
        transform: [...at, { rotate: `${String(rotation)}deg` }, { scale: scale * shrink }],
      };
    }

    const liftFade = interpolate(lift.get(), [0, 0.25], [0, 1], Extrapolation.CLAMP);
    const openFade = interpolate(hold.open.get(), [0, 0.3], [0, 1], Extrapolation.CLAMP);

    return {
      opacity: trailFade * (hold.isOpen.get() ? Math.min(liftFade, openFade) : liftFade),
      transform: [...at, { rotate: `${String(rotation)}deg` }, { scale }],
    };
  });

  const cornerStyle = useAnimatedStyle(() => ({
    borderRadius:
      hold.dockingIndex.get() === index
        ? interpolate(
            hold.dockProgress.get(),
            [0, 1],
            [HOLD_TRAY.tileRadius, STRIP.radius / dockScale],
          )
        : HOLD_TRAY.tileRadius,
  }));

  return (
    <Animated.View style={[frame.tile, { width: size, height: size }, tileStyle]}>
      <Animated.View
        style={[
          frame.photo,
          { backgroundColor: theme.opaqueCard, boxShadow: theme.elevatedShadow },
          cornerStyle,
        ]}
      >
        <Animated.View style={[frame.clip, cornerStyle]}>
          <Image source={{ uri: photo.uri }} resizeMode="cover" style={StyleSheet.absoluteFill} />
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

const frame = StyleSheet.create({
  tile: { position: "absolute" },
  photo: { ...StyleSheet.absoluteFill, borderCurve: "continuous" },
  clip: { ...StyleSheet.absoluteFill, overflow: "hidden", borderCurve: "continuous" },
});
