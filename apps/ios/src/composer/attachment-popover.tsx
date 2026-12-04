import { Image, Linking, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { OverKeyboardView } from "react-native-keyboard-controller";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { Extrapolation, interpolate, useAnimatedStyle } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SFSymbol } from "expo-symbols";
import { canPickFiles } from "../media/files-picker.ts";
import { DarkScheme } from "../ui/dark-scheme.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Bar } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { Row, rowHeights } from "../ui/row.tsx";
import { useTheme, space, iconSizes, typeScale } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { ATTACHMENT_POPOVER, useAttachmentMorph } from "./attachment-morph.ts";
import { AttachmentPhotoGrid } from "./attachment-photo-grid.tsx";
import { busyHandoff } from "./attachment-popover-state.ts";
import type { Handoff } from "./attachment-popover-state.ts";
import { CameraPanel } from "./camera-panel.tsx";
import { useComposerContext } from "./composer-context.ts";
import { PermissionHandoff } from "./permission-handoff.tsx";
import { useAttachmentPopover } from "./use-attachment-popover.ts";
import type { AttachmentPopoverModel } from "./use-attachment-popover.ts";

const CHOICES = (
  [
    { label: "Camera", symbol: "camera.fill", handoff: "camera" },
    { label: "Photos", symbol: "photo.on.rectangle.angled.fill", handoff: "photos" },
    { label: "Files", symbol: "folder.fill", handoff: "files" },
  ] satisfies readonly { label: string; symbol: SFSymbol; handoff: Handoff }[]
).filter((choice) => choice.handoff !== "files" || canPickFiles);

type Choice = (typeof CHOICES)[number];

/**
 * The attachment popover. It grows out of the + inside the capsule into a list of choices, then
 * into the camera or photos panel, and leaves the composer visible below it.
 */
export function AttachmentPopover() {
  const theme = useTheme();
  const { attachments, card } = useComposerContext();
  const model = useAttachmentPopover(attachments);
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const popover = attachments.popover;
  const task = model.state.task;
  const extended = model.state.panel?.extended === true;
  const rowHeight = Math.max(
    rowHeights.compact,
    typeScale.rowLabel.lineHeight * fontScale + space.control * 2,
  );
  const listHeight = ATTACHMENT_POPOVER.padding * 2 + rowHeight * CHOICES.length;
  const panelWidth = windowWidth - space.gutter * 2;

  const morph = useAttachmentMorph({
    progress: popover.progress,
    extend: popover.extend,
    card,
    listHeight,
    panel: { left: space.gutter, width: panelWidth },
    topInset: insets.top + space.turn,
  });

  return (
    <>
      <PermissionHandoff
        presenting={task?.kind === "presenting"}
        onShow={() => void model.runHandoff()}
        onDismiss={model.finishHandoff}
        onRequestClose={() => {
          if (!model.busy) popover.close();
        }}
      />
      <OverKeyboardView visible={task?.kind !== "presenting" && task?.kind !== "dismissing"}>
        <GestureHandlerRootView style={frame.fill} onLayout={model.reveal}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss attachment menu"
            disabled={model.busy}
            style={StyleSheet.absoluteFill}
            onPress={popover.close}
          />
          <Animated.View
            style={[
              frame.surface,
              { backgroundColor: theme.elevated, boxShadow: theme.elevatedShadow },
              morph.surfaceStyle,
            ]}
            pointerEvents={popover.open ? "box-none" : "none"}
          >
            <Animated.View style={[frame.clip, morph.radiusStyle]}>
              <Animated.View
                style={[frame.list, { height: listHeight }, morph.listStyle]}
                pointerEvents={extended ? "none" : "auto"}
                accessibilityElementsHidden={extended}
                importantForAccessibility={extended ? "no-hide-descendants" : "auto"}
              >
                {CHOICES.map((choice, index) => (
                  <ChoiceRow
                    key={choice.handoff}
                    choice={choice}
                    index={index}
                    progress={popover.progress}
                    busy={busyHandoff(task) === choice.handoff}
                    onPress={() => model.choose(choice.handoff)}
                  />
                ))}
              </Animated.View>
              {model.state.panel === undefined ? null : (
                <Animated.View
                  pointerEvents={extended ? "box-none" : "none"}
                  style={[frame.panel, { width: panelWidth }, morph.panelStyle]}
                >
                  <PanelBody model={model} width={panelWidth} />
                  <PanelControls model={model} />
                </Animated.View>
              )}
            </Animated.View>
          </Animated.View>
          <FlyingPhoto />
        </GestureHandlerRootView>
      </OverKeyboardView>
    </>
  );
}

function PanelBody({ model, width }: { model: AttachmentPopoverModel; width: number }) {
  const attachments = useComposerContext().attachments;
  const { panel, notice } = model.state;

  if (notice !== undefined) return <Unavailable title={notice} />;

  if (panel?.mode === "camera") {
    return (
      <CameraPanel
        disabled={model.blocked}
        extend={attachments.popover.extend}
        onCapture={model.captured}
        onCapturing={model.capturing}
      />
    );
  }

  if (attachments.recent?.kind === "denied") {
    return (
      <Unavailable
        title="Photo access is off"
        actions={[
          { label: "Open Settings", prominent: true, onPress: () => void Linking.openSettings() },
        ]}
      />
    );
  }

  if (model.photos.length === 0) return <Unavailable title="No shared photos" />;

  return (
    <AttachmentPhotoGrid
      photos={model.photos}
      selected={model.selected}
      onToggle={model.toggle}
      width={width}
      remaining={attachments.remaining}
      busy={model.blocked}
      onAdd={model.addPhotos}
    />
  );
}

function PanelControls({ model }: { model: AttachmentPopoverModel }) {
  const attachments = useComposerContext().attachments;
  const mode = model.state.panel?.mode;
  const limited = attachments.recent?.kind === "limited" || model.photos.length === 0;

  const back = (
    <GlassButton
      label="Back to attachment choices"
      systemImage="chevron.left"
      iconOnly
      disabled={model.blocked}
      onPress={model.collapse}
    />
  );

  return (
    <View pointerEvents="box-none" style={frame.controls}>
      <Bar>
        {mode === "camera" ? <DarkScheme>{back}</DarkScheme> : back}
        {mode === "photos" && limited ? (
          <GlassButton
            label="Manage photo access"
            systemImage="ellipsis"
            iconOnly
            disabled={model.blocked}
            onPress={() => model.choose("manage")}
          />
        ) : null}
      </Bar>
    </View>
  );
}

function ChoiceRow({
  choice,
  index,
  progress,
  busy,
  onPress,
}: {
  choice: Choice;
  index: number;
  progress: SharedValue<number>;
  busy: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const start = 0.15 + index * 0.1;
  const end = start + 0.4;

  const rowStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.get(), [start, end], [0, 1], Extrapolation.CLAMP),
    transform: [
      { translateY: interpolate(progress.get(), [start, end], [14, 0], Extrapolation.CLAMP) },
    ],
  }));

  const iconStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: interpolate(progress.get(), [start, end], [0.5, 1], Extrapolation.CLAMP) },
    ],
  }));

  return (
    <Animated.View style={rowStyle}>
      <Row
        height="compact"
        leading={
          <Animated.View style={iconStyle}>
            <Glyph name={choice.symbol} size="row" tone="label" />
          </Animated.View>
        }
        title={choice.label}
        lane="menu"
        trailing={
          busy ? <Loader size={iconSizes.status} color={theme.secondaryLabel} /> : undefined
        }
        busy={busy}
        onPress={onPress}
      />
    </Animated.View>
  );
}

function FlyingPhoto() {
  const theme = useTheme();
  const flight = useComposerContext().attachments.flight;

  if (flight.photo === undefined) return null;

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        frame.flying,
        { backgroundColor: theme.opaqueCard, boxShadow: theme.elevatedShadow },
        flight.overlayStyle,
      ]}
    >
      <Image source={{ uri: flight.photo.uri }} resizeMode="cover" style={frame.image} />
    </Animated.View>
  );
}

const frame = StyleSheet.create({
  fill: { flex: 1 },
  surface: { position: "absolute", borderCurve: "continuous" },
  clip: { ...StyleSheet.absoluteFill, overflow: "hidden", borderCurve: "continuous" },
  list: {
    position: "absolute",
    bottom: 0,
    width: ATTACHMENT_POPOVER.width,
    paddingVertical: ATTACHMENT_POPOVER.padding,
  },
  panel: { position: "absolute", top: 0, bottom: 0 },
  controls: { ...StyleSheet.absoluteFill, justifyContent: "flex-end" },
  flying: { position: "absolute", overflow: "hidden", borderCurve: "continuous" },
  image: { width: "100%", height: "100%" },
});
