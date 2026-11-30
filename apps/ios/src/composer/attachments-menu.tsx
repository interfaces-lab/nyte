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
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SymbolView } from "expo-symbols";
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
import type { RecentPhoto } from "../media/recent-photos.ts";
import { controls, overCamera, spacing, typography, useTheme } from "../ui/theme.ts";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ATTACHMENT_MENU, useAttachmentMorph } from "./attachment-morph.ts";
import type { AttachmentFrame } from "./attachment-flight.ts";
import { AttachmentPhotoGrid } from "./attachment-photo-grid.tsx";
import { MORPH_SPRING } from "./composer-geometry.ts";
import type { CardGeometry } from "./composer-geometry.ts";
import type { ComposerAttachments } from "./use-composer-attachments.ts";
import { EmptyState } from "../ui/empty-state.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { GlassView } from "expo-glass-effect";
import { Loader } from "../ui/loader.tsx";

const MENU_ITEMS = [
  { label: "Camera", symbol: "camera.fill", mode: "camera" },
  { label: "Photos", symbol: "photo.on.rectangle.angled.fill", mode: "photos" },
] as const;

type ExtendMode = "camera" | "photos";

type PermissionHandoff =
  | { kind: "idle" }
  | { kind: "presenting" | "dismissing"; action: ExtendMode | "manage" };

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

/**
 * The composer card grown into the attachment surface. It opens over the card's own frame, so the
 * card appears to become the item list and then the photo or camera panel.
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
    ATTACHMENT_MENU.rowHeight,
    typography.body.lineHeight * fontScale + spacing.md * 2,
  );
  const listHeight = ATTACHMENT_MENU.padding * 2 + rowHeight * MENU_ITEMS.length;
  const panelLeft = Math.max(ATTACHMENT_MENU.panelMargin, card.left - spacing.md);

  const panelRight = Math.max(
    ATTACHMENT_MENU.panelMargin,
    windowWidth - card.left - card.width - spacing.md,
  );

  const panelWidth = windowWidth - panelLeft - panelRight;
  const [extended, setExtended] = useState(false);
  const [panelMounted, setPanelMounted] = useState(false);
  const [adding, setAdding] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [selectedPhotos, setSelectedPhotos] = useState<readonly RecentPhoto[]>([]);
  const [handoff, setHandoff] = useState<PermissionHandoff>({ kind: "idle" });
  const permissionRunning = useRef(false);
  const pendingPanel = useRef<ExtendMode | undefined>(undefined);
  const [mode, setMode] = useState<ExtendMode>("photos");
  const [requesting, setRequesting] = useState<ExtendMode | "manage">();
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
    panel: { left: panelLeft, width: panelWidth },
    topInset: insets.top + spacing.xl,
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

  const requestNativePermission = async () => {
    if (handoff.kind !== "presenting" || permissionRunning.current) return;
    permissionRunning.current = true;
    const action = handoff.action;

    try {
      if (action === "photos") await attachments.requestPhotos();
      else if (action === "camera") {
        if (canRequestPermission) await requestPermission();
      } else await attachments.manageAccess();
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

  const chrome =
    mode === "camera" && hasPermission && cameraDevice !== undefined
      ? overCamera.foreground
      : theme.foreground;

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
            style={[styles.surface, surfaceStyle]}
            pointerEvents={attachments.menuOpen ? "box-none" : "none"}
          >
            <AnimatedGlass isInteractive style={[StyleSheet.absoluteFill, radiusStyle]}>
              <Animated.View style={[styles.clip, radiusStyle]}>
                <Animated.View
                  style={[styles.list, { width: card.width, height: listHeight }, listStyle]}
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
                      height={rowHeight}
                      disabled={blocked}
                      busy={requesting === item.mode}
                      onPress={() => void expandTo(item.mode)}
                    />
                  ))}
                </Animated.View>
                {panelMounted ? (
                  <Animated.View
                    pointerEvents={extended ? "box-none" : "none"}
                    style={[styles.panel, { width: panelWidth }, panelStyle]}
                  >
                    {notice !== undefined ? (
                      <EmptyState title={notice} />
                    ) : mode === "camera" ? (
                      <AttachCamera
                        disabled={blocked}
                        extend={extend}
                        onCapture={onCapture}
                        onBusyChange={setCapturing}
                      />
                    ) : access?.kind === "denied" ? (
                      <EmptyState title="Photo access is off">
                        <GlassButton
                          label="Open Settings"
                          onPress={() =>
                            void Linking.openSettings().catch(() =>
                              setNotice("Couldn't open Settings"),
                            )
                          }
                        />
                      </EmptyState>
                    ) : photos.length === 0 ? (
                      <EmptyState title="No shared photos" />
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
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Back to attachment choices"
                        disabled={blocked}
                        onPress={collapseToMenu}
                      >
                        <GlassView isInteractive style={styles.backButton}>
                          <SymbolView
                            name="chevron.left"
                            size={22}
                            tintColor={chrome}
                            weight="semibold"
                          />
                        </GlassView>
                      </Pressable>
                      {mode === "photos" && (access?.kind === "limited" || photos.length === 0) ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Manage photo access"
                          disabled={blocked}
                          onPress={manageAccess}
                          style={styles.managePhotosButton}
                        >
                          <SymbolView name="ellipsis" size={22} tintColor={chrome} />
                        </Pressable>
                      ) : null}
                    </View>
                  </Animated.View>
                ) : null}
              </Animated.View>
            </AnimatedGlass>
          </Animated.View>
          {flight.photo === undefined ? null : (
            <Animated.View pointerEvents="none" style={[styles.photoOverlay, flight.overlayStyle]}>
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
  height,
  disabled,
  busy,
  onPress,
}: {
  item: (typeof MENU_ITEMS)[number];
  index: number;
  progress: SharedValue<number>;
  height: number;
  disabled: boolean;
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
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled, busy }}
        disabled={disabled}
        onPress={onPress}
        style={[styles.item, { height }]}
      >
        <Animated.View style={[styles.itemIcon, { backgroundColor: theme.fill }, iconStyle]}>
          <SymbolView name={item.symbol} size={20} tintColor={theme.foreground} />
        </Animated.View>
        <Text style={[styles.itemLabel, { color: theme.foreground }]}>{item.label}</Text>
        {busy ? <Loader size={20} color={theme.muted} /> : null}
      </Pressable>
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
        <View style={[styles.cameraNotice, { backgroundColor: theme.surface }]}>
          <EmptyState title={hasPermission ? "Camera unavailable" : "Camera access is off"}>
            {hasPermission ? null : (
              <GlassButton
                label="Open Settings"
                onPress={() =>
                  void Linking.openSettings().catch(() =>
                    setCaptureError("Couldn't open Settings."),
                  )
                }
              />
            )}
          </EmptyState>
        </View>
      )}
      {captureError === undefined ? null : (
        <View style={[styles.cameraError, { backgroundColor: theme.surface }]}>
          <Text
            accessibilityRole="alert"
            style={{ color: theme.foreground, fontSize: typography.body.fontSize }}
          >
            {captureError}
          </Text>
          {hasPermission && device !== undefined ? (
            <GlassButton
              label="Try again"
              disabled={busy || !ready || !active}
              onPress={() => void capture()}
            />
          ) : null}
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
            style={styles.captureOuter}
          >
            <View style={styles.captureInner} />
          </Pressable>
        </Animated.View>
      ) : null}
    </View>
  );
}

const AnimatedGlass = Animated.createAnimatedComponent(GlassView);

const styles = StyleSheet.create({
  fullScreen: { flex: 1 },
  surface: { position: "absolute", borderCurve: "continuous" },
  clip: { ...StyleSheet.absoluteFill, overflow: "hidden", borderCurve: "continuous" },
  list: {
    position: "absolute",
    left: 0,
    bottom: 0,
    padding: ATTACHMENT_MENU.padding,
  },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.xs,
  },
  itemIcon: {
    width: controls.touchTarget,
    height: controls.touchTarget,
    borderRadius: controls.touchTarget / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  itemLabel: { ...typography.body, flexShrink: 1 },
  panel: { position: "absolute", top: 0, bottom: 0, left: 0 },
  panelControls: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 17,
    height: ATTACHMENT_MENU.controlsHeight,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
  },
  backButton: {
    width: 46,
    height: 46,
    borderRadius: 23,
    justifyContent: "center",
    alignItems: "center",
  },
  managePhotosButton: {
    width: 46,
    height: 46,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 8,
  },
  photoOverlay: {
    position: "absolute",
    overflow: "hidden",
    borderCurve: "continuous",
    backgroundColor: overCamera.backdrop,
    boxShadow: "0 8px 16px rgba(0,0,0,0.2)",
  },
  overlayImage: { width: "100%", height: "100%" },
  captureButton: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 16,
    alignItems: "center",
    zIndex: 10,
  },
  captureOuter: {
    width: 56,
    height: 56,
    borderRadius: 34,
    borderWidth: 4,
    borderColor: overCamera.foreground,
    justifyContent: "center",
    alignItems: "center",
  },
  captureInner: {
    width: 44,
    height: 44,
    borderRadius: 27,
    backgroundColor: overCamera.foreground,
  },
  cameraNotice: { flex: 1, backgroundColor: overCamera.backdrop },
  cameraError: {
    position: "absolute",
    top: 16,
    left: 16,
    right: 16,
    borderRadius: 16,
    padding: 16,
    gap: 8,
  },
});
