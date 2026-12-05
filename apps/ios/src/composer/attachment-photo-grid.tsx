import { useEffect, useRef } from "react";
import { Image, StyleSheet, View } from "react-native";
import type { ViewInstance } from "react-native";
import { LegendList } from "@legendapp/list/react-native";
import { GestureDetector, useTapGesture } from "react-native-gesture-handler";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { html } from "react-strict-dom";
import { scheduleOnRN } from "react-native-worklets";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import { PhotoPeekView } from "../../modules/nyte-photo-access/src/nyte-photo-access.ts";
import type { RecentPhoto } from "../media/recent-photos.ts";
import { spokenDuration } from "../media/videos.ts";
import { haptic } from "../ui/haptics.ts";
import { useTheme, sizes, radii, textStyles, textTones } from "../ui/theme.ts";
import { ATTACHMENT_SURFACE } from "./attachment-morph.ts";
import type { AttachmentFrame } from "./attachment-flight.ts";
import { useComposerContext } from "./composer-context.ts";
import { VideoBadge } from "./video-badge.tsx";

const SELECTED_SCALE = 0.86;

const SELECTED_RADIUS = 12;

const GAP = sizes.hairline;

const BADGE = { size: 24, ring: 2, offset: 8 } as const;

const PRESS = { scale: 0.9, down: { duration: 120 }, up: { duration: 160 } } as const;

const TAP = { slop: 10, anyLength: 60_000 } as const;

function PhotoCell({
  photo,
  size,
  selected,
  order,
  disabled,
  onToggle,
  onRegister,
}: {
  photo: RecentPhoto;
  size: number;
  selected: boolean;
  order: number;
  disabled: boolean;
  onToggle: (photo: RecentPhoto) => void;
  onRegister: (id: string, cell: ViewInstance | null) => void;
}) {
  const theme = useTheme();
  const press = useSharedValue(1);
  const selection = useSharedValue(selected ? 1 : 0);
  const previous = useRef(photo.id);
  // oxlint-disable-next-line nyte-code/no-direct-effect -- drives the selection value: recycled cells snap, toggled ones animate
  useEffect(() => {
    if (previous.current !== photo.id) {
      previous.current = photo.id;
      selection.set(selected ? 1 : 0);
    } else selection.set(withTiming(selected ? 1 : 0, { duration: 190 }));
  }, [photo.id, selected, selection]);

  const imageStyle = useAnimatedStyle(() => ({
    transform: [{ scale: press.get() * interpolate(selection.get(), [0, 1], [1, SELECTED_SCALE]) }],
    borderRadius: interpolate(selection.get(), [0, 1], [0, SELECTED_RADIUS]),
  }));

  const badgeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(selection.get(), [0, 0.4, 1], [0, 1, 1], Extrapolation.CLAMP),
    transform: [{ scale: interpolate(selection.get(), [0, 1], [0.4, 1], Extrapolation.CLAMP) }],
  }));

  const kind = photo.kind === "video" ? `Video, ${spokenDuration(photo.seconds)}` : "Photo";

  const tap = useTapGesture({
    enabled: !disabled,
    maxDistance: TAP.slop,
    maxDuration: TAP.anyLength,
    onBegin: () => {
      "worklet";

      press.set(withTiming(PRESS.scale, PRESS.down));
    },
    onDeactivate: (event) => {
      "worklet";

      if (!event.canceled) scheduleOnRN(onToggle, photo);
    },
    onFinalize: () => {
      "worklet";

      press.set(withTiming(1, PRESS.up));
    },
  });

  return (
    <GestureDetector gesture={tap}>
      <Animated.View
        accessible
        accessibilityRole="button"
        accessibilityLabel={selected ? `${kind}, attached ${String(order)}` : kind}
        accessibilityHint={selected ? "Removes it from the message" : "Adds it to the message"}
        accessibilityState={{ selected, disabled }}
        onAccessibilityTap={disabled ? undefined : () => onToggle(photo)}
        style={{ width: size, height: size }}
      >
        <View
          ref={(cell) => {
            onRegister(photo.id, cell);

            return () => onRegister(photo.id, null);
          }}
          collapsable={false}
          style={frame.fill}
        >
          <PhotoPeekView
            asset={photo.id}
            actionTitle={selected ? "Remove from Message" : "Add to Message"}
            actionSymbol={selected ? "minus.circle" : "plus.circle"}
            actionEnabled={!disabled}
            onPeekAction={() => onToggle(photo)}
            style={frame.fill}
          >
            <Animated.View style={[frame.clip, imageStyle]}>
              <Image source={{ uri: photo.uri }} resizeMode="cover" style={frame.fill} />
              {photo.kind === "video" ? <VideoBadge seconds={photo.seconds} /> : null}
            </Animated.View>
          </PhotoPeekView>
        </View>
        <Animated.View
          pointerEvents="none"
          style={[
            frame.badge,
            { backgroundColor: theme.selectedAccent, borderColor: theme.inkOnSolid },
            badgeStyle,
          ]}
        >
          <html.span style={[textStyles.meta, textTones.inkOnSolid]}>{order}</html.span>
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

function measureCell(cell: ViewInstance | undefined): Promise<AttachmentFrame | undefined> {
  return new Promise((resolve) => {
    if (cell === undefined) {
      resolve(undefined);

      return;
    }

    cell.measureInWindow((left, top, width, height) => {
      resolve(
        width > 0 && height > 0
          ? { x: left, y: top, width, height, radius: SELECTED_RADIUS }
          : undefined,
      );
    });
  });
}

/**
 * The library's recent photos and videos inside the grown capsule. A video carries how long it
 * runs, and goes into the strip as a chip that exports it small enough to send. Tapping one puts it in the strip below,
 * flying there from its cell, and marks the cell with its place in the strip; tapping it again
 * takes it back out. Holding one lifts it out full size over a blur, with Add or Remove under it. Nothing waits for a confirmation, so the field and Send stay live throughout.
 * A cell's tap is a Gesture Handler gesture, not a responder, so the list keeps the keyboard up for
 * every touch rather than only the ones a responder handles.
 */
export function AttachmentPhotoGrid({
  photos,
  width,
}: {
  photos: readonly RecentPhoto[];
  width: number;
}) {
  const attachments = useComposerContext().attachments;
  const cells = useRef(new Map<string, ViewInstance>());
  const order = attachments.order;
  const full = attachments.disabled;
  const cellSize = (width - GAP * 2) / 3;

  const register = (id: string, cell: ViewInstance | null) => {
    if (cell === null) cells.current.delete(id);
    else cells.current.set(id, cell);
  };

  const toggle = async (photo: RecentPhoto) => {
    haptic("selection");

    if (order.has(photo.id)) {
      attachments.toggleRecent(photo);

      return;
    }

    attachments.toggleRecent(photo, await measureCell(cells.current.get(photo.id)));
  };

  return (
    <LegendList
      data={photos}
      extraData={order}
      keyExtractor={(photo) => photo.id}
      numColumns={3}
      estimatedItemSize={cellSize + GAP}
      recycleItems
      drawDistance={600}
      style={frame.grid}
      columnWrapperStyle={{ gap: GAP }}
      contentContainerStyle={{ gap: GAP, paddingBottom: ATTACHMENT_SURFACE.controlsHeight }}
      keyboardShouldPersistTaps="always"
      showsVerticalScrollIndicator={false}
      renderItem={({ item }) => (
        <PhotoCell
          photo={item}
          size={cellSize}
          selected={order.has(item.id)}
          order={order.get(item.id) ?? 0}
          disabled={full && !order.has(item.id)}
          onToggle={(photo) => void toggle(photo)}
          onRegister={register}
        />
      )}
    />
  );
}

const frame = StyleSheet.create({
  grid: { flex: 1 },
  fill: { width: "100%", height: "100%" },
  clip: { width: "100%", height: "100%", overflow: "hidden" },
  badge: {
    position: "absolute",
    top: BADGE.offset,
    end: BADGE.offset,
    minWidth: BADGE.size,
    height: BADGE.size,
    borderRadius: radii.capsule,
    borderWidth: BADGE.ring,
    alignItems: "center",
    justifyContent: "center",
  },
});
