import { Image, StyleSheet } from "react-native";
import { SymbolView } from "expo-symbols";
import Animated, {
  cubicBezier,
  Extrapolation,
  interpolate,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
} from "react-native-reanimated";
import type { RecentPhoto } from "../media/recent-photos.ts";
import { spokenDuration } from "../media/videos.ts";
import { useTheme, radii } from "../ui/theme.ts";
import { addCenter } from "./composer-geometry.ts";
import type { CardGeometry } from "./composer-geometry.ts";
import {
  HOLD_MOTION,
  HOLD_TRAY,
  spreadPeak,
  tileCenterX,
  trayAbove,
  trayMetrics,
} from "./hold-tray-geometry.ts";
import type { HoldState } from "./use-hold-tray.ts";
import { VideoBadge } from "./video-badge.tsx";

const MARK = { duration: 180, easing: cubicBezier(0.23, 1, 0.32, 1) } as const;

/**
 * One recent photo or video in the hold tray; a video carries how long it runs. It lifts off the + and spreads into its place in the row, and
 * grows under a finger. A chosen one carries a ring and a check until it is taken back out of the
 * strip. The row's gestures handle its touches; VoiceOver activates it directly. Under Reduce
 * Motion the tiles fade in place instead.
 */
export function HoldTrayTile({
  photo,
  index,
  count,
  hold,
  card,
  selected,
  interactive,
  disabled,
  onToggle,
}: {
  photo: RecentPhoto;
  index: number;
  count: number;
  hold: HoldState;
  card: CardGeometry;
  /** Whether the photo is in the strip, or on its way there. */
  selected: boolean;
  /** Whether the tray is open, so VoiceOver reads the tile. */
  interactive: boolean;
  /** Whether the strip is full, so an unchosen tile can't be added. */
  disabled: boolean;
  onToggle: () => void;
}) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const lift = useSharedValue(0);
  const move = useSharedValue(0);
  const hover = useSharedValue(0);
  const depth = count > 1 ? index / (count - 1) : 0;
  const size = trayMetrics(count, card, 0).size;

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
        lift.set(withSpring(1, HOLD_MOTION.tileLift));
        move.set(
          withDelay(
            HOLD_MOTION.spreadDelay + index * HOLD_MOTION.openStagger,
            withSpring(1, HOLD_MOTION.tileMove),
          ),
        );

        return;
      }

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
    const tray = trayAbove(count, card);
    const anchor = addCenter(card);
    const spread = Math.min(Math.max(move.get(), 0), 1);
    const stackX = anchor.x + index * HOLD_TRAY.stackOffset;
    const arc = HOLD_TRAY.trailArc * depth * spreadPeak(move.get());
    const centerX = stackX + (tileCenterX(index, tray) - stackX) * move.get();

    const centerY =
      anchor.y +
      (tray.centerY - anchor.y) * lift.get() -
      index * HOLD_TRAY.stackOffset * (1 - spread) -
      arc +
      hold.drag.get() * spread;

    const scale =
      (HOLD_TRAY.startScale +
        (HOLD_TRAY.stackScale - HOLD_TRAY.startScale) * lift.get() +
        (1 - HOLD_TRAY.stackScale) * move.get()) *
      (1 + (HOLD_TRAY.hoverScale - 1) * hover.get());

    const rotation = (HOLD_TRAY.startRotation + index * HOLD_TRAY.rotationStep) * (1 - spread);
    const trailFade = 1 - HOLD_TRAY.trailFade * depth * spreadPeak(move.get());
    const at = [{ translateX: centerX - size / 2 }, { translateY: centerY - size / 2 }];

    if (reduced) {
      return {
        opacity: interpolate(hold.open.get(), [0, 1], [0, 1], Extrapolation.CLAMP),
        transform: [...at, { scale }],
      };
    }

    const liftFade = interpolate(lift.get(), [0, 0.25], [0, 1], Extrapolation.CLAMP);
    const openFade = interpolate(hold.open.get(), [0, 0.3], [0, 1], Extrapolation.CLAMP);

    return {
      opacity: trailFade * (hold.isOpen.get() ? Math.min(liftFade, openFade) : liftFade),
      transform: [...at, { rotate: `${String(rotation)}deg` }, { scale }],
    };
  });

  return (
    <Animated.View
      accessible={interactive}
      accessibilityElementsHidden={!interactive}
      importantForAccessibility={interactive ? "yes" : "no-hide-descendants"}
      accessibilityRole="button"
      accessibilityLabel={
        photo.kind === "video"
          ? `Recent video ${String(index + 1)} of ${String(count)}, ${spokenDuration(photo.seconds)}`
          : `Recent photo ${String(index + 1)} of ${String(count)}`
      }
      accessibilityHint={selected ? "Removes it from the message" : "Adds it to the message"}
      accessibilityState={{ selected, disabled: disabled && !selected }}
      onAccessibilityTap={onToggle}
      style={[frame.tile, { width: size, height: size }, tileStyle]}
    >
      <Animated.View
        style={[
          frame.photo,
          {
            backgroundColor: theme.opaqueCard,
            boxShadow: selected
              ? `0 0 0 ${String(HOLD_TRAY.selectedRing)}px ${theme.selectedAccent}, ${theme.elevatedShadow}`
              : theme.elevatedShadow,
          },
        ]}
      >
        <Animated.View style={frame.clip}>
          <Image source={{ uri: photo.uri }} resizeMode="cover" style={StyleSheet.absoluteFill} />
          {photo.kind === "video" ? <VideoBadge seconds={photo.seconds} /> : null}
        </Animated.View>
      </Animated.View>
      <Animated.View
        style={[
          frame.badge,
          {
            backgroundColor: theme.selectedAccent,
            borderColor: theme.inkOnSolid,
            opacity: selected ? 1 : 0,
            transform: [{ scale: selected ? 1 : 0.4 }],
            transitionProperty: ["opacity", "transform"],
            transitionDuration: reduced ? 0 : MARK.duration,
            transitionTimingFunction: MARK.easing,
          },
        ]}
      >
        <SymbolView
          name="checkmark"
          size={HOLD_TRAY.badgeMark}
          weight="bold"
          tintColor={theme.inkOnSolid}
        />
      </Animated.View>
    </Animated.View>
  );
}

const frame = StyleSheet.create({
  tile: { position: "absolute" },
  photo: {
    ...StyleSheet.absoluteFill,
    borderRadius: HOLD_TRAY.tileRadius,
    borderCurve: "continuous",
  },
  clip: {
    ...StyleSheet.absoluteFill,
    overflow: "hidden",
    borderRadius: HOLD_TRAY.tileRadius,
    borderCurve: "continuous",
  },
  badge: {
    position: "absolute",
    top: HOLD_TRAY.badgeInset,
    end: HOLD_TRAY.badgeInset,
    width: HOLD_TRAY.badge,
    height: HOLD_TRAY.badge,
    borderRadius: radii.capsule,
    borderWidth: HOLD_TRAY.badgeRing,
    alignItems: "center",
    justifyContent: "center",
  },
});
