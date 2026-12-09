import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { RefObject } from "react";
import { Image, Linking, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import type { LayoutChangeEvent, ViewInstance } from "react-native";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { OverKeyboardView } from "react-native-keyboard-controller";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { DarkScheme } from "../ui/dark-scheme.tsx";
import { GlassSurface } from "../ui/glass.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Loader } from "../ui/loader.tsx";
import { Row } from "../ui/row.tsx";
import {
  iconSizes,
  radii,
  sizes,
  space,
  textStyles,
  textTones,
  tokens,
  useTheme,
} from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { AddCircle, PlusGlyph } from "./add-circle.tsx";
import {
  ATTACHMENT_SURFACE,
  menuWidthBounds,
  panelEdges,
  useSurfaceMorph,
} from "./attachment-morph.ts";
import type { PanelEdges } from "./attachment-morph.ts";
import { AttachmentPhotoGrid } from "./attachment-photo-grid.tsx";
import { busyHandoff } from "./attachment-surface-state.ts";
import type { Handoff } from "./attachment-surface-state.ts";
import { CameraPanel } from "./camera-panel.tsx";
import { useComposerContext } from "./composer-context.ts";
import { CAPSULE } from "./composer-geometry.ts";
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

/**
 * The all-in-one morphed composer surface: a single glass shape that takes over the composer
 * capsule's exact frame and morphs it directly into the attachment choices, then into the camera
 * or photo grid, covering the keyboard cleanly when extended. The resting capsule hides while this
 * surface is mounted so there is never a second glass pill underneath.
 */
export function AttachmentSurface({ placeholder }: { placeholder: string }) {
  const composer = useComposerContext();
  const { attachments, card } = composer;
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const surface = attachments.surface;
  const done = useRef<ViewInstance>(null);
  const root = useRef<ViewInstance>(null);
  const [rootOrigin, setRootOrigin] = useState({ x: 0, y: 0 });
  const choices = attachments.pasteOffered ? [...CHOICES, PASTE] : CHOICES;
  const bounds = menuWidthBounds(card.width);
  const [menu, setMenu] = useState<{ width: number; height: number }>();
  const panel = panelEdges(window, insets);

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
  });

  useMountEffect(() => () => attachments.flight.landOn(undefined));

  const measureRoot = useEffectEvent(() => {
    root.current?.measureInWindow((x, y) =>
      setRootOrigin((current) => (current.x === x && current.y === y ? current : { x, y })),
    );
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- updates keyboard-window origin after rotation or split-view resize
  useEffect(() => {
    const frameId = requestAnimationFrame(() => measureRoot());

    return () => cancelAnimationFrame(frameId);
  }, [window.width, window.height]);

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
    <OverKeyboardView visible>
      <GestureHandlerRootView
        style={frame.fill}
        accessibilityViewIsModal
        onAccessibilityEscape={escape}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close attachments"
          disabled={!surface.open}
          pointerEvents={surface.open ? "auto" : "none"}
          onPress={() => surface.close()}
          style={StyleSheet.absoluteFill}
        />
        <GlassSurface
          variant="morph"
          materialized={morph.materialized}
          pointerEvents={surface.open ? "box-none" : "none"}
          style={morph.shapeStyle}
        >
          <Animated.View pointerEvents="none" style={[frame.composerEcho, morph.composerStyle]}>
            <ComposerEcho placeholder={placeholder} draft={composer.draft} />
          </Animated.View>
          <View
            pointerEvents="box-none"
            style={[frame.layer, frame.menuRoom, { width: bounds.max }]}
          >
            <Animated.View
              onLayout={measureMenu}
              style={[frame.menu, { width: bounds.max }, morph.menuStyle]}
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
              <MenuCloseRow onPress={() => surface.close()} />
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
              <PanelControls model={model} done={done} panel={panel} />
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
          <FlyingPhoto />
        </View>
      </GestureHandlerRootView>
    </OverKeyboardView>
  );
}

function ComposerEcho({ placeholder, draft }: { placeholder: string; draft: string }) {
  const theme = useTheme();
  const text = draft.trim() === "" ? placeholder : draft;
  const muted = draft.trim() === "";

  return (
    <View style={frame.echoRow}>
      <View style={frame.echoSlot}>
        <AddCircle>
          <PlusGlyph muted={false} />
        </AddCircle>
      </View>
      <View style={frame.echoField}>
        <html.span style={[textStyles.body, muted && textTones.secondaryLabel, echoStyles.line]}>
          {text}
        </html.span>
      </View>
      <View style={frame.echoSlot}>
        <SymbolView
          name="mic"
          size={iconSizes.navigation}
          weight="regular"
          tintColor={theme.label}
        />
      </View>
    </View>
  );
}

function MenuCloseRow({ onPress }: { onPress: () => void }) {
  const theme = useTheme();

  return (
    <View style={[frame.closeRow, { borderTopColor: theme.divider }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close attachments"
        onPress={onPress}
        style={frame.closeButton}
      >
        <View style={[frame.closeCircle, { backgroundColor: theme.buttonFill }]}>
          <SymbolView
            name="xmark"
            size={iconSizes.chip}
            weight="semibold"
            tintColor={theme.label}
          />
        </View>
        <html.span style={[textStyles.cardButton, textTones.secondaryLabel]}>Close</html.span>
      </Pressable>
    </View>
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
}: {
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
        <View ref={done} collapsable={false}>
          <GlassButton
            label={staged === 0 ? "Done" : `Done · ${String(staged)}`}
            accessibilityLabel={
              staged === 0 ? "Done" : `Done, ${String(staged)} attached to the message`
            }
            size="target"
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
      height="compact"
      leading={
        <html.div style={circle.fill}>
          <Glyph name={choice.symbol} size="row" tone="label" />
        </html.div>
      }
      title={choice.label}
      accessibilityLabel={choice.label}
      lane="circle"
      trailing={busy ? <Loader size={iconSizes.status} color={theme.secondaryLabel} /> : undefined}
      busy={busy}
      onPress={onPress}
    />
  );
}

/**
 * The copy of a photo on its way into the strip, or, while this surface covers the strip, into
 * the Done button. It draws in whichever window is on top.
 */
export function FlyingPhoto() {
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
  layer: { position: "absolute", top: 0, left: 0 },
  composerEcho: { position: "absolute", bottom: 0, left: 0, right: 0 },
  echoRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: sizes.target,
    padding: CAPSULE.padding,
  },
  echoSlot: {
    width: sizes.target,
    height: sizes.target,
    alignItems: "center",
    justifyContent: "center",
  },
  echoField: { flex: 1, minWidth: 0, justifyContent: "center" },
  menuRoom: { alignItems: "flex-start" },
  menu: { paddingTop: ATTACHMENT_SURFACE.menuPadding, paddingBottom: space.tight },
  closeRow: {
    marginTop: space.tight,
    marginHorizontal: space.slot,
    paddingTop: space.tight,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  closeButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minHeight: sizes.target,
  },
  closeCircle: {
    width: sizes.target - space.control * 2,
    height: sizes.target - space.control * 2,
    borderRadius: radii.capsule,
    alignItems: "center",
    justifyContent: "center",
  },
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

const echoStyles = css.create({
  line: {
    overflow: "hidden",
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
  },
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
