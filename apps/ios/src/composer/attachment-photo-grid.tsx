import { useEffect, useRef } from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import type { ViewInstance } from "react-native";
import { LegendList } from "@legendapp/list/react-native";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { html } from "react-strict-dom";
import type { RecentPhoto } from "../media/recent-photos.ts";
import { Button } from "../ui/button.tsx";
import { Bar } from "../ui/layout.tsx";
import { useTheme, sizes, radii, textStyles, textTones } from "../ui/theme.ts";
import { ATTACHMENT_POPOVER } from "./attachment-morph.ts";
import type { AttachmentFrame } from "./attachment-flight.ts";

const SELECTED_SCALE = 0.86;

const SELECTED_RADIUS = 12;

const GAP = sizes.hairline;

const BADGE = { size: 24, ring: 2, offset: 8 } as const;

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

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Select photo"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={() => onToggle(photo)}
      onPressIn={() => press.set(withTiming(0.9, { duration: 120 }))}
      onPressOut={() => press.set(withTiming(1, { duration: 160 }))}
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
        <Animated.View style={[frame.clip, imageStyle]}>
          <Image source={{ uri: photo.uri }} resizeMode="cover" style={frame.fill} />
        </Animated.View>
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
    </Pressable>
  );
}

function measureSelected(cell: ViewInstance | undefined): Promise<AttachmentFrame | undefined> {
  return new Promise((resolve) => {
    if (cell === undefined) {
      resolve(undefined);

      return;
    }

    cell.measureInWindow((left, top, width, height) => {
      const inset = (width * (1 - SELECTED_SCALE)) / 2;

      resolve(
        width > 0 && height > 0
          ? {
              x: left + inset,
              y: top + inset,
              width: width * SELECTED_SCALE,
              height: height * SELECTED_SCALE,
              radius: SELECTED_RADIUS,
            }
          : undefined,
      );
    });
  });
}

export function AttachmentPhotoGrid({
  photos,
  selected,
  onToggle,
  width,
  remaining,
  busy,
  onAdd,
}: {
  photos: readonly RecentPhoto[];
  selected: readonly RecentPhoto[];
  onToggle: (photo: RecentPhoto) => void;
  width: number;
  remaining: number;
  busy: boolean;
  onAdd: (photos: readonly RecentPhoto[], from: AttachmentFrame | undefined) => Promise<void>;
}) {
  const cells = useRef(new Map<string, ViewInstance>());
  const order = new Map(selected.map((photo, index) => [photo.id, index + 1]));
  const cellSize = (width - GAP * 2) / 3;

  const label =
    selected.length === 0
      ? "Select"
      : `Add ${selected.length} photo${selected.length === 1 ? "" : "s"}`;

  const register = (id: string, cell: ViewInstance | null) => {
    if (cell === null) cells.current.delete(id);
    else cells.current.set(id, cell);
  };

  const add = async () => {
    const single = selected.length === 1 ? selected[0] : undefined;
    const from =
      single === undefined ? undefined : await measureSelected(cells.current.get(single.id));

    await onAdd(selected, from);
  };

  return (
    <View style={frame.grid}>
      <LegendList
        data={photos}
        extraData={order}
        keyExtractor={(photo) => photo.id}
        numColumns={3}
        estimatedItemSize={cellSize + GAP}
        recycleItems
        drawDistance={600}
        columnWrapperStyle={{ gap: GAP }}
        contentContainerStyle={{ gap: GAP, paddingBottom: ATTACHMENT_POPOVER.controlsHeight }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        renderItem={({ item }) => (
          <PhotoCell
            photo={item}
            size={cellSize}
            selected={order.has(item.id)}
            order={order.get(item.id) ?? 0}
            disabled={busy || (!order.has(item.id) && selected.length >= remaining)}
            onToggle={onToggle}
            onRegister={register}
          />
        )}
      />
      <View pointerEvents="box-none" style={frame.controls}>
        <Bar justify="end">
          <Button
            label={label}
            size="regular"
            variant={selected.length > 0 ? "primary" : "secondary"}
            busy={busy}
            disabled={selected.length === 0}
            onPress={() => void add()}
          />
        </Bar>
      </View>
    </View>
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
  controls: { ...StyleSheet.absoluteFill, justifyContent: "flex-end" },
});
