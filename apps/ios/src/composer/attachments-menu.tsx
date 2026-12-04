import { useRef, useState } from "react";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import {
  AppState,
  AccessibilityInfo,
  Image,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { getPermissionsAsync } from "expo-media-library";
import { OverKeyboardView } from "react-native-keyboard-controller";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  withSpring,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import {
  Camera,
  useCameraDevice,
  useCameraPermission,
  usePhotoOutput,
} from "react-native-vision-camera";
import { prepareImage } from "../media/attachments.ts";
import type { StagedImage } from "../media/attachments.ts";
import { canPickFiles, pickImageFiles } from "../media/files-picker.ts";
import type { RecentPhoto } from "../media/recent-photos.ts";
import { css, html } from "react-strict-dom";
import { tokens, useTheme, space, iconSizes, radii, typeScale, textStyles } from "../ui/theme.ts";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ATTACHMENT_MENU, useAttachmentMorph } from "./attachment-morph.ts";
import type { AttachmentFrame } from "./attachment-flight.ts";
import { AttachmentPhotoGrid } from "./attachment-photo-grid.tsx";
import { MORPH_SPRING } from "./composer-geometry.ts";
import type { CardGeometry } from "./composer-geometry.ts";
import type { ComposerAttachments } from "./use-composer-attachments.ts";
import { Button } from "../ui/button.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Bar, Inset } from "../ui/layout.tsx";
import { Row, rowHeights } from "../ui/row.tsx";
import { Loader } from "../ui/loader.tsx";
import { DarkScheme } from "../ui/dark-scheme.tsx";
import { Unavailable } from "../ui/unavailable.tsx";

const MENU_ITEMS = (
  [
    { label: "Camera", symbol: "camera.fill", mode: "camera" },
    { label: "Photos", symbol: "photo.on.rectangle.angled.fill", mode: "photos" },
    { label: "Files", symbol: "folder.fill", mode: "files" },
  ] as const
).filter((item) => item.mode !== "files" || canPickFiles);

type ExtendMode = "camera" | "photos";

type HandoffAction = ExtendMode | "manage" | "files";

type PermissionHandoff =
  | { kind: "idle" }
  | { kind: "presenting" | "dismissing"; action: HandoffAction };

type FilesOutcome =
  | { kind: "cancelled" }
  | { kind: "picked"; uris: readonly string[] }
  | { kind: "failed" };

async function prepareMode(
  mode: ExtendMode,
  camera: { granted: boolean; requestable: boolean },
  readPhotos: () => Promise<void>,
): Promise<"ready" | "ask" | "failed"> {
  if (mode === "camera") return camera.granted || !camera.requestable ? "ready" : "ask";

  try {
    if (!(await getPermissionsAsync(false, ["photo"])).granted) return "ask";
    await readPhotos();

    return "ready";
  } catch {
    return "failed";
  }
}

function pickFiles(limit: number): Promise<FilesOutcome> {
  return pickImageFiles(limit).then(
    (uris) => (uris.length === 0 ? { kind: "cancelled" } : { kind: "picked", uris }),
    () => ({ kind: "failed" }),
  );
}

/**
 * The attachment popover. It grows out of the + circle above the composer into the item list and
 * then the photo or camera panel, and leaves the composer visible below it.
 */
export function AttachmentsMenu({
  attachments,
  card,
  onCapture,
}: {
  attachments: ComposerAttachments;
  card: CardGeometry;
  onCapture: (image: StagedImage) => void;
}) {
  const theme = useTheme();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { access, flight, progress, extend, remaining } = attachments;
  const rowHeight = Math.max(
    rowHeights.compact,
    typeScale.rowLabel.lineHeight * fontScale + space.control * 2,
  );

  const listHeight = ATTACHMENT_MENU.padding * 2 + rowHeight * MENU_ITEMS.length;
  const panelWidth = windowWidth - space.gutter * 2;
  const [extended, setExtended] = useState(false);
  const [panelMounted, setPanelMounted] = useState(false);
  const [adding, setAdding] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [selectedPhotos, setSelectedPhotos] = useState<readonly RecentPhoto[]>([]);
  const [handoff, setHandoff] = useState<PermissionHandoff>({ kind: "idle" });
  const permissionRunning = useRef(false);
  const pendingPanel = useRef<ExtendMode | undefined>(undefined);
  const filesOutcome = useRef<FilesOutcome>({ kind: "cancelled" });
  const [mode, setMode] = useState<ExtendMode>("photos");
  const [requesting, setRequesting] = useState<HandoffAction>();
  const [notice, setNotice] = useState<string>();
  const { hasPermission, canRequestPermission, requestPermission } = useCameraPermission();
  const cameraDevice = useCameraDevice("back");

  const operationBusy =
    requesting !== undefined ||
    handoff.kind !== "idle" ||
    adding ||
    capturing ||
    attachments.landing.active;

  const blocked = attachments.disabled || operationBusy || !attachments.menuOpen;
  const photos = access === undefined || access.kind === "denied" ? [] : [...access.photos];
  const availableIds = new Set(photos.map((photo) => photo.id));
  const sharedSelection = selectedPhotos.filter((photo) => availableIds.has(photo.id));

  const { surfaceStyle, radiusStyle, listStyle, panelStyle } = useAttachmentMorph({
    progress,
    extend,
    card,
    listHeight,
    panel: { left: space.gutter, width: panelWidth },
    topInset: insets.top + space.turn,
  });

  const showPanel = (next: ExtendMode) => {
    setMode(next);
    setExtended(true);
    setPanelMounted(true);
    extend.set(withSpring(1, MORPH_SPRING));
  };

  const expandTo = async (next: ExtendMode) => {
    if (blocked) return;
    setRequesting(next);
    setNotice(undefined);
    setSelectedPhotos([]);

    const prepared = await prepareMode(
      next,
      { granted: hasPermission, requestable: canRequestPermission },
      attachments.loadPhotos,
    );

    if (prepared === "ask") {
      attachments.cover(false);
      setHandoff({ kind: "presenting", action: next });

      return;
    }

    if (prepared === "failed") {
      setNotice(next === "photos" ? "Couldn't load photos" : "Couldn't open camera");
    }
    setRequesting(undefined);
    showPanel(next);
  };

  const manageAccess = () => {
    if (blocked) return;
    setRequesting("manage");
    setNotice(undefined);
    attachments.cover(false);
    setHandoff({ kind: "presenting", action: "manage" });
  };

  const openFiles = () => {
    if (blocked) return;
    setRequesting("files");
    setNotice(undefined);
    filesOutcome.current = { kind: "cancelled" };
    attachments.cover(false);
    setHandoff({ kind: "presenting", action: "files" });
  };

  const finishFiles = () => {
    const outcome = filesOutcome.current;
    filesOutcome.current = { kind: "cancelled" };

    if (outcome.kind === "cancelled") return;
    attachments.close();

    if (outcome.kind === "failed") attachments.reportError("Couldn't open Files.");
    else if (outcome.uris.length > 0) attachments.attachFiles(outcome.uris);
  };

  const requestNativePermission = async () => {
    if (handoff.kind !== "presenting" || permissionRunning.current) return;
    permissionRunning.current = true;
    const action = handoff.action;

    try {
      if (action === "photos") await attachments.requestPhotos();
      else if (action === "camera") {
        if (canRequestPermission) await requestPermission();
      } else if (action === "files") filesOutcome.current = await pickFiles(remaining);
      else await attachments.manageAccess();
    } catch {
      setNotice(action === "camera" ? "Couldn't open camera" : "Couldn't load photos");
    }

    permissionRunning.current = false;
    setHandoff({ kind: "dismissing", action });
  };

  const collapseToMenu = () => {
    setSelectedPhotos([]);
    setExtended(false);
    extend.set(
      withSpring(0, MORPH_SPRING, (finished) => {
        "worklet";

        if (finished) scheduleOnRN(setPanelMounted, false);
      }),
    );
  };

  const addPhotos = async (selected: readonly RecentPhoto[], from: AttachmentFrame | undefined) => {
    if (blocked || selected.length === 0) return;
    setAdding(true);

    const prepared = await attachments
      .prepare(selected.filter((photo) => availableIds.has(photo.id)))
      .catch((cause: unknown) => {
        setNotice(cause instanceof Error ? cause.message : "Couldn't attach photos");

        return [];
      });

    setAdding(false);
    const single = prepared.length === 1 ? prepared[0] : undefined;

    if (single !== undefined && from !== undefined) {
      attachments.fly(single, from);

      return;
    }

    if (prepared.length === 0) return;
    attachments.add(prepared);
    attachments.close();
  };

  const overCamera = mode === "camera" && hasPermission && cameraDevice !== undefined;

  const backButton = (
    <GlassButton
      label="Back to attachment choices"
      systemImage="chevron.left"
      iconOnly
      disabled={blocked}
      onPress={collapseToMenu}
    />
  );

  return (
    <>
      <Modal
        visible={handoff.kind === "presenting"}
        transparent
        animationType="none"
        presentationStyle="overFullScreen"
        onRequestClose={() => {
          if (!operationBusy) attachments.close();
        }}
        onShow={() => void requestNativePermission()}
        onDismiss={() => {
          if (handoff.kind !== "dismissing") return;
          pendingPanel.current =
            handoff.action === "camera" || handoff.action === "photos" ? handoff.action : undefined;
          setRequesting(undefined);
          setHandoff({ kind: "idle" });

          if (handoff.action === "files") finishFiles();
        }}
      >
        <View style={styles.fullScreen} />
      </Modal>
      <OverKeyboardView visible={handoff.kind === "idle"}>
        <GestureHandlerRootView
          style={styles.fullScreen}
          onLayout={() => {
            attachments.cover(true);
            const next = pendingPanel.current;

            if (next !== undefined) {
              pendingPanel.current = undefined;
              showPanel(next);
            }
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss attachment menu"
            disabled={operationBusy}
            style={StyleSheet.absoluteFill}
            onPress={attachments.close}
          />
          <Animated.View
            style={[
              styles.surface,
              { backgroundColor: theme.elevated, boxShadow: theme.elevatedShadow },
              surfaceStyle,
            ]}
            pointerEvents={attachments.menuOpen ? "box-none" : "none"}
          >
            <Animated.View style={[styles.clip, radiusStyle]}>
              <Animated.View
                style={[styles.list, { height: listHeight }, listStyle]}
                pointerEvents={extended ? "none" : "auto"}
                accessibilityElementsHidden={extended}
                importantForAccessibility={extended ? "no-hide-descendants" : "auto"}
              >
                {MENU_ITEMS.map((item, index) => (
                  <AttachmentMenuRow
                    key={item.mode}
                    index={index}
                    item={item}
                    progress={progress}
                    busy={requesting === item.mode}
                    onPress={() => (item.mode === "files" ? openFiles() : void expandTo(item.mode))}
                  />
                ))}
              </Animated.View>
              {panelMounted ? (
                <Animated.View
                  pointerEvents={extended ? "box-none" : "none"}
                  style={[styles.panel, { width: panelWidth }, panelStyle]}
                >
                  {notice !== undefined ? (
                    <Unavailable title={notice} />
                  ) : mode === "camera" ? (
                    <AttachCamera
                      disabled={blocked}
                      extend={extend}
                      onCapture={onCapture}
                      onBusyChange={setCapturing}
                    />
                  ) : access?.kind === "denied" ? (
                    <Unavailable
                      title="Photo access is off"
                      actions={[
                        {
                          label: "Open Settings",
                          prominent: true,
                          onPress: () =>
                            void Linking.openSettings().catch(() =>
                              setNotice("Couldn't open Settings"),
                            ),
                        },
                      ]}
                    />
                  ) : photos.length === 0 ? (
                    <Unavailable title="No shared photos" />
                  ) : (
                    <AttachmentPhotoGrid
                      photos={photos}
                      selected={sharedSelection}
                      onToggle={(photo) =>
                        setSelectedPhotos((current) => {
                          const shared = current.filter((item) => availableIds.has(item.id));

                          return shared.some((item) => item.id === photo.id)
                            ? shared.filter((item) => item.id !== photo.id)
                            : shared.length >= remaining
                              ? shared
                              : [...shared, photo];
                        })
                      }
                      width={panelWidth}
                      remaining={remaining}
                      busy={blocked}
                      onAdd={addPhotos}
                    />
                  )}
                  <View pointerEvents="box-none" style={styles.panelControls}>
                    <Bar>
                      {overCamera ? <DarkScheme>{backButton}</DarkScheme> : backButton}
                      {mode === "photos" && (access?.kind === "limited" || photos.length === 0) ? (
                        <GlassButton
                          label="Manage photo access"
                          systemImage="ellipsis"
                          iconOnly
                          disabled={blocked}
                          onPress={manageAccess}
                        />
                      ) : null}
                    </Bar>
                  </View>
                </Animated.View>
              ) : null}
            </Animated.View>
          </Animated.View>
          {flight.photo === undefined ? null : (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.photoOverlay,
                { backgroundColor: theme.opaqueCard, boxShadow: theme.elevatedShadow },
                flight.overlayStyle,
              ]}
            >
              <Image
                source={{ uri: flight.photo.uri }}
                resizeMode="cover"
                style={styles.overlayImage}
              />
            </Animated.View>
          )}
        </GestureHandlerRootView>
      </OverKeyboardView>
    </>
  );
}

function AttachmentMenuRow({
  item,
  index,
  progress,
  busy,
  onPress,
}: {
  item: (typeof MENU_ITEMS)[number];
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
            <Glyph name={item.symbol} size="row" tone="label" />
          </Animated.View>
        }
        title={item.label}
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

function AttachCamera({
  disabled,
  extend,
  onCapture,
  onBusyChange,
}: {
  disabled: boolean;
  extend: SharedValue<number>;
  onCapture: (image: StagedImage) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const theme = useTheme();
  const device = useCameraDevice("back");
  const { hasPermission } = useCameraPermission();
  const output = usePhotoOutput({ qualityPrioritization: "balanced" });
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [captureError, setCaptureError] = useState<string>();
  const mounted = useRef(true);
  const capturePending = useRef(false);
  const [active, setActive] = useState(AppState.currentState === "active");

  const shutterStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: interpolate(extend.get(), [0, 0.6, 1], [20, 20, 0]) },
      { scale: interpolate(extend.get(), [0, 0.6, 1], [0, 0, 1]) },
    ],
  }));

  useMountEffect(() => {
    mounted.current = true;

    const subscription = AppState.addEventListener("change", (state) =>
      setActive(state === "active"),
    );

    return () => {
      mounted.current = false;
      subscription.remove();
    };
  });

  const capture = async () => {
    if (
      disabled ||
      !ready ||
      capturePending.current ||
      !active ||
      !hasPermission ||
      device === undefined
    ) {
      return;
    }
    capturePending.current = true;
    setBusy(true);
    onBusyChange(true);
    setCaptureError(undefined);
    AccessibilityInfo.announceForAccessibility("Taking photo");

    try {
      const photo = await output.capturePhotoToFile({ flashMode: "off" }, {});

      if (mounted.current) {
        const image = await prepareImage(photo.filePath);

        if (mounted.current) onCapture(image);
      }
    } catch {
      if (mounted.current) setCaptureError("Couldn't take photo. Try again.");
    }

    capturePending.current = false;

    if (mounted.current) {
      setBusy(false);
      onBusyChange(false);
    }
  };

  return (
    <View style={styles.fullScreen}>
      {hasPermission && device !== undefined ? (
        <Camera
          style={StyleSheet.absoluteFill}
          device={device}
          outputs={[output]}
          isActive={active}
          onStarted={() => setReady(true)}
          onStopped={() => setReady(false)}
        />
      ) : (
        <View style={styles.fullScreen}>
          <Unavailable
            title={hasPermission ? "Camera unavailable" : "Camera access is off"}
            actions={
              hasPermission
                ? []
                : [
                    {
                      label: "Open Settings",
                      prominent: true,
                      onPress: () =>
                        void Linking.openSettings().catch(() =>
                          setCaptureError("Couldn't open Settings."),
                        ),
                    },
                  ]
            }
          />
        </View>
      )}
      {captureError === undefined ? null : (
        <View pointerEvents="box-none" style={styles.top}>
          <Inset>
            <html.div style={blocks.cameraError}>
              <html.p role="alert" style={[textStyles.content, blocks.message]}>
                {captureError}
              </html.p>
              {hasPermission && device !== undefined ? (
                <Button
                  label="Try again"
                  size="regular"
                  variant="secondary"
                  disabled={busy || !ready || !active}
                  onPress={() => void capture()}
                />
              ) : null}
            </html.div>
          </Inset>
        </View>
      )}
      {hasPermission && device !== undefined ? (
        <Animated.View style={[styles.captureButton, shutterStyle]} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Take photo"
            accessibilityState={{ busy }}
            disabled={disabled || !ready || !active || !hasPermission || device === undefined}
            onPress={() => void capture()}
            style={[styles.captureOuter, { borderColor: theme.inkOnSolid }]}
          >
            <View style={[styles.captureInner, { backgroundColor: theme.inkOnSolid }]} />
          </Pressable>
        </Animated.View>
      ) : null}
    </View>
  );
}

const SHUTTER = { outer: 56, ring: 4, inner: 44 } as const;

const styles = StyleSheet.create({
  fullScreen: { flex: 1 },
  surface: { position: "absolute", borderCurve: "continuous" },
  clip: { ...StyleSheet.absoluteFill, overflow: "hidden", borderCurve: "continuous" },
  list: {
    position: "absolute",
    bottom: 0,
    width: ATTACHMENT_MENU.width,
    paddingVertical: ATTACHMENT_MENU.padding,
  },
  panel: { position: "absolute", top: 0, bottom: 0 },
  panelControls: { ...StyleSheet.absoluteFill, justifyContent: "flex-end" },
  photoOverlay: { position: "absolute", overflow: "hidden", borderCurve: "continuous" },
  overlayImage: { width: "100%", height: "100%" },
  top: { ...StyleSheet.absoluteFill, paddingTop: space.gutter },
  captureButton: {
    ...StyleSheet.absoluteFill,
    justifyContent: "flex-end",
    alignItems: "center",
    paddingBottom: space.gutter,
    zIndex: 10,
  },
  captureOuter: {
    width: SHUTTER.outer,
    height: SHUTTER.outer,
    borderRadius: radii.capsule,
    borderWidth: SHUTTER.ring,
    justifyContent: "center",
    alignItems: "center",
  },
  captureInner: { width: SHUTTER.inner, height: SHUTTER.inner, borderRadius: radii.capsule },
});

const blocks = css.create({
  cameraError: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: space.control,
    padding: space.gutter,
    borderRadius: radii.card,
    borderCurve: "continuous",
    backgroundColor: tokens.elevated,
    boxShadow: tokens.elevatedShadow,
  },
  message: { margin: 0, textAlign: "start" },
});
