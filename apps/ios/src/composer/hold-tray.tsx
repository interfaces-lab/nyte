import { AccessibilityInfo, Linking, Pressable, StyleSheet, View } from "react-native";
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
import { SymbolView } from "expo-symbols";
import { Button } from "../ui/button.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { haptic } from "../ui/haptics.ts";
import { iconSizes, radii, sizes, space, textStyles, tokens, useTheme } from "../ui/theme.ts";
import { css, html } from "react-strict-dom";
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
import { Text } from "@nyte-ai/ui/text";

const BAND_OPACITY = 0.88;

const SWIPE_START = 10;

const ALBUM_PILL_GAP = space.control;

const ACCESS_CARD_HEIGHT = 160;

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
  const photos =
    recent === undefined || recent.kind === "denied" || recent.kind === "undetermined"
      ? []
      : recent.photos;
  const tiles = photos.slice(0, HOLD_TRAY.maxTiles);
  const count = tiles.length;
  const interactive = trayInteractive(tray.phase);
  const size = trayMetrics(Math.max(count, 1), card, 0).size;
  const contentHeight = count > 0 ? size + sizes.target + ALBUM_PILL_GAP : ACCESS_CARD_HEIGHT;
  const bandHeight = HOLD_TRAY.bandFade + contentHeight + HOLD_TRAY.trayOffset;
  const rowHeight = size + HOLD_TRAY.hoverSlopY * 2;

  const openAlbum = () => {
    haptic("selection");
    attachments.surface.show("photos");
  };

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

      if (!event.canceled && swipeDismisses(event.translationY, event.velocityY, size)) {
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
    transform: [{ translateY: cardTop(card) - bandHeight }],
    opacity: interpolate(hold.open.get(), [0.15, 1], [0, 1], Extrapolation.CLAMP),
  }));

  const outsideStyle = useAnimatedStyle(() => ({
    height: Math.max(0, cardTop(card) - bandHeight),
  }));

  const rowStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: trayAbove(Math.max(count, 1), card).centerY - rowHeight / 2 }],
  }));

  const albumBarStyle = useAnimatedStyle(() => {
    const progress = hold.open.get();
    const rowTop = trayAbove(Math.max(count, 1), card).centerY - size / 2;
    const pulled = hold.drag.get();

    return {
      top: rowTop - sizes.target - ALBUM_PILL_GAP + pulled,
      opacity: interpolate(progress, [0.25, 0.9], [0, 1], Extrapolation.CLAMP),
      transform: [
        { translateY: reduced ? 0 : (1 - progress) * 10 },
        { scale: reduced ? 1 : 0.92 + 0.08 * progress },
      ],
    };
  });

  const accessCardStyle = useAnimatedStyle(() => {
    const progress = hold.open.get();
    const bottom = cardTop(card) - HOLD_TRAY.trayOffset;

    return {
      top: bottom - ACCESS_CARD_HEIGHT,
      opacity: interpolate(progress, [0.1, 0.85], [0, 1], Extrapolation.CLAMP),
      transform: [
        { translateY: reduced ? 0 : (1 - progress) * 16 },
        { scale: reduced ? 1 : 0.94 + 0.06 * progress },
      ],
    };
  });

  if (tray.phase === "hidden") return null;

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill} onAccessibilityEscape={close}>
      {interactive ? (
        <Animated.View style={[frame.outside, outsideStyle]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close recent photos"
            onPressIn={close}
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
      {count > 0 ? (
        <>
          <Animated.View
            pointerEvents={interactive ? "box-none" : "none"}
            style={[frame.albumBar, { left: card.left, width: card.width }, albumBarStyle]}
          >
            <GlassButton label="Photos" systemImage="photo.on.rectangle" onPress={openAlbum} />
          </Animated.View>
          <GestureDetector gesture={gesture}>
            <Animated.View
              pointerEvents={interactive ? "auto" : "none"}
              style={[
                frame.row,
                { left: card.left, width: card.width, height: rowHeight },
                rowStyle,
              ]}
            />
          </GestureDetector>
          <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
            {tiles.map((photo, index) => (
              <View
                key={photo.id}
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, { zIndex: count - index }]}
              >
                <HoldTrayTile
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
              </View>
            ))}
          </View>
        </>
      ) : (
        <Animated.View
          pointerEvents={interactive ? "auto" : "none"}
          style={[frame.accessWrap, { left: card.left, width: card.width }, accessCardStyle]}
        >
          <PhotoAccessRequestCard
            access={recent?.kind}
            onAllow={() => {
              haptic("selection");
              void attachments.requestRecent();
            }}
            onManage={() => {
              haptic("selection");
              void attachments.manageRecent();
            }}
            onOpenSettings={() => {
              close();
              void Linking.openSettings();
            }}
            onOpenAlbum={openAlbum}
          />
        </Animated.View>
      )}
    </View>
  );
}

function PhotoAccessRequestCard({
  access,
  onAllow,
  onManage,
  onOpenSettings,
  onOpenAlbum,
}: {
  access: "granted" | "limited" | "undetermined" | "denied" | undefined;
  onAllow: () => void;
  onManage: () => void;
  onOpenSettings: () => void;
  onOpenAlbum: () => void;
}) {
  const theme = useTheme();
  const denied = access === "denied";
  const empty = access === "granted" || access === "limited";

  const title = denied
    ? "Photo access is off"
    : empty
      ? "No recent photos"
      : "Quick photo previews";

  const body = denied
    ? "Enable Photos in Settings to preview and attach recent shots from here."
    : empty
      ? "Choose photos to share with Nyte or open the photo album."
      : "Allow photo access to fan out recent shots whenever you hold +.";

  return (
    <html.div style={gateStyles.card}>
      <html.div style={gateStyles.header}>
        <SymbolView name="photo.on.rectangle.angled" size={iconSizes.row} tintColor={theme.label} />
        <html.span style={textStyles.title}>{title}</html.span>
      </html.div>
      <Text size="base" tone="secondary" tabular>
        {body}
      </Text>
      <html.div style={gateStyles.actions}>
        {denied ? (
          <Button variant="solid" size="md" onClick={onOpenSettings}>
            Open Settings
          </Button>
        ) : empty ? (
          <Button variant="solid" size="md" onClick={onManage}>
            Choose Photos
          </Button>
        ) : (
          <Button variant="solid" size="md" onClick={onAllow}>
            Allow Photos
          </Button>
        )}
        <Button variant="outline" size="md" onClick={onOpenAlbum}>
          Open Album
        </Button>
      </html.div>
    </html.div>
  );
}

const frame = StyleSheet.create({
  outside: { position: "absolute", top: 0, start: 0, end: 0 },
  band: { position: "absolute", top: 0, start: 0, end: 0 },
  row: { position: "absolute", top: 0 },
  albumBar: {
    position: "absolute",
    flexDirection: "row",
    alignItems: "center",
    paddingStart: HOLD_TRAY.trayInset,
  },
  accessWrap: { position: "absolute" },
});

const gateStyles = css.create({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: space.control,
    padding: space.slot,
    borderRadius: radii.group,
    borderCurve: "continuous",
    backgroundColor: tokens.elevated,
    boxShadow: tokens.elevatedShadow,
  },
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
  },
  actions: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    paddingTop: space.tight,
  },
});
