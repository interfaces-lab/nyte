import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { RefObject } from "react";
import {
  Image,
  Keyboard,
  Linking,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import type { LayoutChangeEvent, ViewInstance } from "react-native";
import type { SFSymbol } from "expo-symbols";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { OverKeyboardView } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle, useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { DarkScheme } from "../ui/dark-scheme.tsx";
import { GlassSurface, useReduceTransparency } from "../ui/glass.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Loader } from "../ui/loader.tsx";
import { Row } from "../ui/row.tsx";
import { useTheme, space, iconSizes, radii, tokens } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import {
  ATTACHMENT_SURFACE,
  menuWidthBounds,
  panelEdges,
  useSurfaceMorph,
} from "./attachment-morph.ts";
import type { PanelEdges } from "./attachment-morph.ts";
import type { FlyingAttachment } from "./attachment-flight.ts";
import { flightTransform, landingFrame } from "./attachment-flight-geometry.ts";
import { STRIP, slotOrigin } from "./composer-geometry.ts";
import { AttachmentPhotoGrid } from "./attachment-photo-grid.tsx";
import { busyHandoff } from "./attachment-surface-state.ts";
import type { Handoff } from "./attachment-surface-state.ts";
import { CameraPanel } from "./camera-panel.tsx";
import { useComposerContext } from "./composer-context.ts";
import { useAttachmentSurface } from "./use-attachment-surface.ts";
import type { AttachmentSurfaceModel } from "./use-attachment-surface.ts";

const DONE_LANDING = 28;

interface Choice {
  readonly label: string;
  readonly symbol: SFSymbol;
  readonly handoff: Handoff;
}

const CHOICES: readonly Choice[] = [
  { label: "Camera", symbol: "camera", handoff: "camera" },
  { label: "Photos", symbol: "photo.on.rectangle", handoff: "photos" },
  { label: "Files", symbol: "paperclip", handoff: "files" },
];

const PASTE: Choice = { label: "Paste", symbol: "doc.on.clipboard", handoff: "paste" };

/** Presents the attachment choices and the selected panel above the keyboard. */
export function AttachmentSurface() {
  const opaque = useReduceTransparency();
  const { attachments, card } = useComposerContext();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const surface = attachments.surface;
  const done = useRef<ViewInstance>(null);
  const root = useRef<ViewInstance>(null);
  const [rootOrigin, setRootOrigin] = useState({ x: 0, y: 0 });
  const [overlayVisible, setOverlayVisible] = useState(true);
  const choices = attachments.pasteOffered ? [...CHOICES, PASTE] : CHOICES;
  const bounds = menuWidthBounds(card.width);
  const [menu, setMenu] = useState<{ width: number; height: number }>();
  const panel = panelEdges(window, insets);

  const measureRoot = useEffectEvent(() => {
    root.current?.measureInWindow((x, y) =>
      setRootOrigin((current) => (current.x === x && current.y === y ? current : { x, y })),
    );
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps FlyingPhoto origin accurate after window resize or rotation
  useEffect(() => {
    const frameId = requestAnimationFrame(() => measureRoot());

    return () => cancelAnimationFrame(frameId);
  }, [window.width, window.height]);

  const landOnDone = () =>
    done.current?.measureInWindow((x, y, width, height) => {
      if (width === 0) return;

      attachments.flight.landOn({
        x: x + (width - DONE_LANDING) / 2,
        y: y + (height - DONE_LANDING) / 2,
        width: DONE_LANDING,
        height: DONE_LANDING,
        radius: DONE_LANDING / 2,
      });
    });

  const model = useAttachmentSurface(attachments, landOnDone);
  const extended = model.state.panel?.extended === true;

  const morph = useSurfaceMorph({
    progress: surface.progress,
    extend: surface.extend,
    card,
    menu: menu ?? { width: bounds.max, height: 0 },
    panel,
    opaque,
  });

  useMountEffect(() => {
    let reattachFrame: number | undefined;
    const onKeyboardHide = Keyboard.addListener("keyboardDidHide", () => {
      // WARNING: OverKeyboardView stays attached to UIRemoteKeyboardWindow until hidden and re-shown, so re-attach on keyboardDidHide to move it onto the active app window.
      setOverlayVisible(false);
      if (reattachFrame !== undefined) cancelAnimationFrame(reattachFrame);
      reattachFrame = requestAnimationFrame(() => {
        reattachFrame = undefined;
        setOverlayVisible(true);
        measureRoot();
      });
    });

    return () => {
      onKeyboardHide.remove();
      if (reattachFrame !== undefined) cancelAnimationFrame(reattachFrame);
      attachments.flight.landOn(undefined);
    };
  });

  const measureMenu = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    if (menu === undefined) surface.reveal();
    if (menu?.width === layout.width && menu.height === layout.height) return;

    setMenu({ width: layout.width, height: layout.height });
  };

  const escape = () => {
    if (extended) model.collapse();
    else surface.close();
  };

  return (
    <OverKeyboardView visible={overlayVisible}>
      <GestureHandlerRootView
        style={frame.fill}
        accessibilityViewIsModal
        onAccessibilityEscape={escape}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close attachments"
          disabled={!surface.open}
          onPress={() => surface.close()}
          style={StyleSheet.absoluteFill}
        />
        <GlassSurface
          variant="morph"
          materialized={morph.materialized}
          pointerEvents={surface.open ? "box-none" : "none"}
          style={morph.shapeStyle}
        >
          <View
            pointerEvents="box-none"
            style={[frame.layer, frame.menuRoom, { width: bounds.max }]}
          >
            <Animated.View
              onLayout={measureMenu}
              style={[frame.menu, { minWidth: bounds.min, maxWidth: bounds.max }, morph.menuStyle]}
              pointerEvents={extended ? "none" : "auto"}
              accessibilityElementsHidden={extended}
              importantForAccessibility={extended ? "no-hide-descendants" : "auto"}
            >
              {choices.map((choice) => (
                <ChoiceRow
                  key={choice.handoff}
                  choice={choice}
                  busy={busyHandoff(model.state.task) === choice.handoff}
                  onPress={() => model.choose(choice.handoff)}
                />
              ))}
            </Animated.View>
          </View>
          {model.state.panel === undefined ? null : (
            <Animated.View
              pointerEvents={extended ? "box-none" : "none"}
              accessibilityElementsHidden={!extended}
              importantForAccessibility={extended ? "auto" : "no-hide-descendants"}
              style={[frame.layer, { width: panel.width }, morph.panelStyle]}
            >
              <PanelBody model={model} width={panel.width} />
              <PanelControls model={model} done={done} panel={panel} onDoneLayout={landOnDone} />
            </Animated.View>
          )}
        </GlassSurface>
        <View
          ref={root}
          collapsable={false}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          onLayout={() =>
            root.current?.measureInWindow((x, y) =>
              setRootOrigin((current) => (current.x === x && current.y === y ? current : { x, y })),
            )
          }
        />
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { transform: [{ translateX: -rootOrigin.x }, { translateY: -rootOrigin.y }] },
          ]}
        >
          <FlyingPhoto origin={rootOrigin} />
        </View>
      </GestureHandlerRootView>
    </OverKeyboardView>
  );
}

function PanelBody({ model, width }: { model: AttachmentSurfaceModel; width: number }) {
  const attachments = useComposerContext().attachments;
  const { notice } = model.state;
  const mode = model.state.panel?.mode;

  if (notice !== undefined) {
    return (
      <View style={frame.centered}>
        <Unavailable title={notice} />
      </View>
    );
  }

  if (mode === "camera") {
    return (
      <DarkScheme>
        <CameraPanel
          disabled={model.blocked}
          extend={attachments.surface.extend}
          onCapture={model.captured}
          onCapturing={model.capturing}
        />
      </DarkScheme>
    );
  }

  if (attachments.recent?.kind === "undetermined") {
    return (
      <View style={frame.centered}>
        <Unavailable
          title="Allow photo access"
          description="Choose photos right from your composer without leaving the chat."
          actions={[{ label: "Allow Photos", prominent: true, onPress: model.requestPhotos }]}
        />
      </View>
    );
  }

  if (attachments.recent?.kind === "denied") {
    return (
      <View style={frame.centered}>
        <Unavailable
          title="Photo access is off"
          actions={[
            { label: "Open Settings", prominent: true, onPress: () => void Linking.openSettings() },
          ]}
        />
      </View>
    );
  }

  if (model.photos.length === 0) {
    return (
      <View style={frame.centered}>
        <Unavailable title="No shared photos" />
      </View>
    );
  }

  return <AttachmentPhotoGrid photos={model.photos} width={width} />;
}

function PanelControls({
  model,
  done,
  panel,
  onDoneLayout,
}: {
  onDoneLayout: () => void;
  model: AttachmentSurfaceModel;
  done: RefObject<ViewInstance | null>;
  panel: PanelEdges;
}) {
  const attachments = useComposerContext().attachments;
  const mode = model.state.panel?.mode;
  const limited = attachments.recent?.kind === "limited" || model.photos.length === 0;
  const staged = attachments.photos.length + attachments.pending.length + attachments.files.length;
  const inset = { padding: panel.controlInset };

  const back = (
    <GlassButton
      label="Back to attachment choices"
      systemImage="chevron.left"
      iconOnly
      size="target"
      disabled={model.busy}
      onPress={model.collapse}
    />
  );

  if (mode === "camera") {
    return (
      <View pointerEvents="box-none" style={[frame.controls, inset]}>
        <DarkScheme>{back}</DarkScheme>
      </View>
    );
  }

  return (
    <View pointerEvents="box-none" style={[frame.controls, inset]}>
      {back}
      <View pointerEvents="box-none" style={frame.trailing}>
        {limited ? (
          <GlassButton
            label="Manage photo access"
            systemImage="ellipsis"
            iconOnly
            size="target"
            disabled={model.busy}
            onPress={() => model.choose("manage")}
          />
        ) : null}
        <View
          ref={done}
          onLayout={onDoneLayout}
          collapsable={false}
          accessible
          accessibilityRole="button"
          accessibilityLabel={
            staged === 0 ? "Done" : `Done, ${String(staged)} attached to the message`
          }
          onAccessibilityTap={() => attachments.surface.close()}
        >
          <GlassButton
            label={staged === 0 ? "Done" : `Done \u00B7 ${String(staged)}`}
            size="target"
            prominent={staged > 0}
            disabled={model.busy}
            onPress={() => attachments.surface.close()}
          />
        </View>
      </View>
    </View>
  );
}

function ChoiceRow({
  choice,
  busy,
  onPress,
}: {
  choice: Choice;
  busy: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();

  return (
    <Row
      size="compact"
      leading={
        <html.div style={circle.fill}>
          <Glyph name={choice.symbol} size="row" tone="label" />
        </html.div>
      }
      label={choice.label}
      accessibilityLabel={choice.label}
      lane="circle"
      trailing={busy ? <Loader size={iconSizes.status} color={theme.secondaryLabel} /> : undefined}
      busy={busy}
      onClick={onPress}
    />
  );
}

/** Draws every selection in flight over the currently visible attachment surface. */
export function FlyingPhoto({ origin }: { origin?: { x: number; y: number } }) {
  const { thumbs, flight } = useComposerContext().attachments;
  return flight.photos.map((photo) => {
    const index = thumbs.findIndex((thumb) => thumb.key === photo.key);
    return index < 0 ? null : (
      <FlyingThumb key={photo.key} photo={photo} index={index} origin={origin} />
    );
  });
}

function FlyingThumb({
  photo,
  index,
  origin,
}: {
  photo: FlyingAttachment;
  index: number;
  origin: { x: number; y: number } | undefined;
}) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const { attachments, card } = useComposerContext();
  const { cover } = attachments.flight;
  const { extend } = attachments.surface;
  const { from, progress } = photo;
  const style = useAnimatedStyle(() => {
    const slot = {
      ...slotOrigin(card, index),
      width: STRIP.thumb,
      height: STRIP.thumb,
      radius: STRIP.radius,
    };
    const to = landingFrame(slot, cover.get(), extend.get(), origin);
    const amount = progress.get();
    return {
      ...flightTransform(from, to, reduced ? 1 : amount),
      opacity: reduced ? amount : 1,
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      style={[
        frame.flying,
        {
          left: from.x,
          top: from.y,
          width: from.width,
          height: from.height,
          backgroundColor: theme.opaqueCard,
          boxShadow: theme.elevatedShadow,
        },
        style,
      ]}
    >
      <Image source={{ uri: photo.uri }} resizeMode="cover" style={frame.image} />
    </Animated.View>
  );
}

const frame = StyleSheet.create({
  fill: { flex: 1 },
  layer: { position: "absolute", top: 0, left: 0 },
  menuRoom: { alignItems: "flex-start" },
  menu: { paddingVertical: ATTACHMENT_SURFACE.menuPadding },
  centered: { flex: 1, justifyContent: "center" },
  controls: {
    ...StyleSheet.absoluteFill,
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
  },
  trailing: { flexDirection: "row", alignItems: "center", gap: space.control },
  flying: { position: "absolute", overflow: "hidden", borderCurve: "continuous" },
  image: { width: "100%", height: "100%" },
});

const circle = css.create({
  fill: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: "100%",
    aspectRatio: 1,
    borderRadius: radii.capsule,
    backgroundColor: tokens.translucentCard,
  },
});
