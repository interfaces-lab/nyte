import { StyleSheet, View, useWindowDimensions } from "react-native";
import { OverKeyboardView } from "react-native-keyboard-controller";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import type { RecentPhoto } from "../media/recent-photos.ts";
import { useTheme, sizes } from "../ui/theme.ts";
import { AddCircle, PlusGlyph } from "./add-circle.tsx";
import { ADD } from "./composer-geometry.ts";
import type { CardGeometry } from "./composer-geometry.ts";
import { HOLD_TRAY } from "./hold-tray-geometry.ts";
import { HoldTrayTile } from "./hold-tray-tile.tsx";
import type { HoldState } from "./hold-tray-tile.tsx";

const BAND = { top: 0, middle: 0.88, bottom: 0.7 } as const;

/**
 * The recent photos a held + fans out above the capsule. It takes no touches: the + button's own
 * gesture tracks the finger, picks the hovered tile on release, and docks it into the strip. A
 * fading band of paper covers the screen below the tiles, with a copy of the + on top of it.
 */
export function HoldTray({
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
  const bandHeight = Math.max(windowHeight - bandTop, 1);

  const bandStyle = useAnimatedStyle(() => ({
    opacity: interpolate(hold.open.get(), [0.15, 1], [0, 1], Extrapolation.CLAMP),
  }));

  const addStyle = useAnimatedStyle(() => ({
    opacity: hold.open.get() > HOLD_TRAY.settled ? 1 : 0,
    transform: [
      { translateX: hold.anchorX.get() - sizes.target / 2 },
      { translateY: hold.anchorY.get() - sizes.target / 2 },
    ],
  }));

  const turnStyle = useAnimatedStyle(() => {
    const open = reduced ? Math.round(hold.open.get()) : hold.open.get();

    return { transform: [{ rotate: `${String(open * ADD.turn)}deg` }] };
  });

  return (
    <OverKeyboardView visible={visible}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Animated.View style={[frame.band, { top: bandTop, height: bandHeight }, bandStyle]}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id="hold-band" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={theme.paper} stopOpacity={BAND.top} />
                <Stop
                  offset={Math.min(HOLD_TRAY.bandFade / bandHeight, 1)}
                  stopColor={theme.paper}
                  stopOpacity={BAND.middle}
                />
                <Stop offset="1" stopColor={theme.paper} stopOpacity={BAND.bottom} />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill="url(#hold-band)" />
          </Svg>
        </Animated.View>
        {photos
          .map((photo, index) => (
            <HoldTrayTile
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
        <Animated.View style={[frame.add, addStyle]}>
          <AddCircle>
            <Animated.View style={turnStyle}>
              <PlusGlyph muted={false} />
            </Animated.View>
          </AddCircle>
        </Animated.View>
      </View>
    </OverKeyboardView>
  );
}

const frame = StyleSheet.create({
  band: { position: "absolute", width: "100%" },
  add: {
    position: "absolute",
    width: sizes.target,
    height: sizes.target,
    alignItems: "center",
    justifyContent: "center",
  },
});
