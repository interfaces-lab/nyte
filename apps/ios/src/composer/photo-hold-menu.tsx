import { Image, StyleSheet, View, useWindowDimensions } from "react-native";
import { OverKeyboardView } from "react-native-keyboard-controller";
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
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import type { RecentPhoto } from "../media/recent-photos.ts";
import { GlassSurface } from "../ui/glass.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { layout, useTheme } from "../ui/theme.ts";
import { STRIP, slotOrigin } from "./composer-geometry.ts";
import type { CardGeometry } from "./composer-geometry.ts";
import { HOLD_MENU, HOLD_MOTION, spreadPeak, tileCenterX, trayMetrics } from "./hold-menu.ts";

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
 * The recent-photo tray a held + fans out above the composer. It takes no touches: the + button's
 * own gesture tracks the finger, picks the hovered tile on release, and docks it into the card.
 */
export function PhotoHoldMenu({
  visible,
  bandTop,
  photos,
  hold,
  card,
}: {
  visible: boolean;
  bandTop: number;
  photos: readonly RecentPhoto[];
  hold: HoldState;
  card: CardGeometry;
}) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { open, anchorX, anchorY } = hold;
  const bandHeight = Math.max(windowHeight - bandTop, 1);

  const bandStyle = useAnimatedStyle(() => ({
    opacity: interpolate(open.get(), [0.15, 1], [0, 1], Extrapolation.CLAMP),
  }));

  const buttonStyle = useAnimatedStyle(() => ({
    opacity: open.get() > HOLD_MENU.settled ? 1 : 0,
    transform: [
      { translateX: anchorX.get() - layout.target / 2 },
      { translateY: anchorY.get() - layout.target / 2 },
    ],
  }));

  const iconStyle = useAnimatedStyle(() => ({
    transform: [
      {
        rotate: `${(reduced ? Math.round(open.get()) : open.get()) * HOLD_MENU.iconRotation}deg`,
      },
    ],
  }));

  return (
    <OverKeyboardView visible={visible}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Animated.View style={[styles.band, { top: bandTop, height: bandHeight }, bandStyle]}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id="hold-band" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={theme.paper} stopOpacity={0} />
                <Stop
                  offset={Math.min(HOLD_MENU.bandFade / bandHeight, 1)}
                  stopColor={theme.paper}
                  stopOpacity={0.88}
                />
                <Stop offset="1" stopColor={theme.paper} stopOpacity={0.7} />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill="url(#hold-band)" />
          </Svg>
        </Animated.View>
        {photos
          .map((photo, index) => (
            <PhotoTile
              key={photo.id}
              photo={photo}
              index={index}
              count={photos.length}
              windowWidth={windowWidth}
              hold={hold}
              card={card}
            />
          ))
          .reverse()}
        <Animated.View style={[styles.button, buttonStyle]}>
          <GlassSurface>
            <Animated.View style={[styles.icon, iconStyle]}>
              <Glyph name="plus" size="button" tone="label" />
            </Animated.View>
          </GlassSurface>
        </Animated.View>
      </View>
    </OverKeyboardView>
  );
}

function PhotoTile({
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
  const lift = useSharedValue(0);
  const move = useSharedValue(0);
  const hover = useSharedValue(0);
  const depth = count > 1 ? index / (count - 1) : 0;
  const size = trayMetrics(count, windowWidth, 0).size;
  const dockScale = STRIP.thumb / size;

  useAnimatedReaction(
    () => isOpen.get(),
    (current, previous) => {
      if (current === previous || (!current && previous === null)) return;

      if (reduced) {
        if (current) {
          lift.set(1);
          move.set(1);
        }

        return;
      }

      if (current) {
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

      if (dockingIndex.get() >= 0) return;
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
    () => hovered.get() === index,
    (current, previous) => {
      if (current !== previous) hover.set(withSpring(current ? 1 : 0, HOLD_MOTION.hover));
    },
  );

  const tileStyle = useAnimatedStyle(() => {
    const tray = trayMetrics(count, windowWidth, trayBottom.get());
    const spread = Math.min(Math.max(move.get(), 0), 1);
    const stackX = anchorX.get() + index * HOLD_MENU.stackOffset;
    const arc = HOLD_MENU.trailArc * depth * spreadPeak(move.get());
    const centerX = stackX + (tileCenterX(index, tray) - stackX) * move.get();

    const centerY =
      anchorY.get() +
      (tray.centerY - anchorY.get()) * lift.get() -
      index * HOLD_MENU.stackOffset * (1 - spread) -
      arc;

    const scale =
      (HOLD_MENU.startScale +
        (HOLD_MENU.stackScale - HOLD_MENU.startScale) * lift.get() +
        (1 - HOLD_MENU.stackScale) * move.get()) *
      (1 + (HOLD_MENU.hoverScale - 1) * hover.get());

    const rotation = (HOLD_MENU.startRotation + index * HOLD_MENU.rotationStep) * (1 - spread);

    const trailFade = 1 - HOLD_MENU.trailFade * depth * spreadPeak(move.get());

    if (reduced) {
      const fade = interpolate(open.get(), [0, 1], [0, 1], Extrapolation.CLAMP);

      return {
        opacity: dockingIndex.get() === index ? 1 - dockProgress.get() : fade,
        transform: [
          { translateX: centerX - size / 2 },
          { translateY: centerY - size / 2 },
          { scale },
        ],
      };
    }

    if (dockingIndex.get() === index) {
      const docked = dockProgress.get();
      const slot = slotOrigin(card, dockSlot.get());

      return {
        opacity: 1,
        transform: [
          {
            translateX: interpolate(docked, [0, 1], [centerX, slot.x + STRIP.thumb / 2]) - size / 2,
          },
          {
            translateY: interpolate(docked, [0, 1], [centerY, slot.y + STRIP.thumb / 2]) - size / 2,
          },
          { rotate: `${interpolate(docked, [0, 1], [rotation, 0])}deg` },
          { scale: interpolate(docked, [0, 1], [scale, dockScale]) },
        ],
      };
    }

    if (dockingIndex.get() >= 0) {
      return {
        opacity: trailFade * interpolate(open.get(), [0.25, 1], [0, 1], Extrapolation.CLAMP),
        transform: [
          { translateX: centerX - size / 2 },
          { translateY: centerY - size / 2 },
          { rotate: `${rotation}deg` },
          {
            scale:
              scale *
              interpolate(open.get(), [0, 1], [HOLD_MENU.dismissScale, 1], Extrapolation.CLAMP),
          },
        ],
      };
    }

    const liftFade = interpolate(lift.get(), [0, 0.25], [0, 1], Extrapolation.CLAMP);

    return {
      opacity:
        trailFade *
        (isOpen.get()
          ? Math.min(liftFade, interpolate(open.get(), [0, 0.3], [0, 1], Extrapolation.CLAMP))
          : liftFade),
      transform: [
        { translateX: centerX - size / 2 },
        { translateY: centerY - size / 2 },
        { rotate: `${rotation}deg` },
        { scale },
      ],
    };
  });

  const photoStyle = useAnimatedStyle(() => ({
    borderRadius:
      dockingIndex.get() === index
        ? interpolate(dockProgress.get(), [0, 1], [HOLD_MENU.tileRadius, STRIP.radius / dockScale])
        : HOLD_MENU.tileRadius,
  }));

  return (
    <Animated.View style={[styles.tile, { width: size, height: size }, tileStyle]}>
      <Animated.View
        style={[
          styles.photo,
          { backgroundColor: theme.opaqueCard, boxShadow: theme.elevatedShadow },
          photoStyle,
        ]}
      >
        <Animated.View style={[styles.clip, photoStyle]}>
          <Image source={{ uri: photo.uri }} resizeMode="cover" style={StyleSheet.absoluteFill} />
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  band: { position: "absolute", width: "100%" },
  tile: { position: "absolute" },
  photo: { ...StyleSheet.absoluteFill, borderCurve: "continuous" },
  clip: { ...StyleSheet.absoluteFill, overflow: "hidden", borderCurve: "continuous" },
  button: { position: "absolute" },
  icon: { alignItems: "center", justifyContent: "center" },
});
