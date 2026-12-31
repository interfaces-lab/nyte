import { use, useRef, useState, useSyncExternalStore } from "react";
import { Alert, Image, Keyboard, Linking, Modal, StyleSheet, View } from "react-native";
import type { ViewInstance } from "react-native";
import {
  GestureDetector,
  GestureHandlerRootView,
  useExclusiveGestures,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withDecay,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { photoAccess } from "../../modules/nyte-photo-access/src/nyte-photo-access.ts";
import { PhotoReply } from "../composer/photo-reply.ts";
import { prepareImage } from "../media/attachments.ts";
import { discardAttachment } from "../media/files-picker.ts";
import { canReadPhotoText } from "../media/photo-file.ts";
import { savePhoto, sharePhoto } from "../media/photo-export.ts";
import { DarkScheme } from "../ui/dark-scheme.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { LayoutModalBoundary, Bar, WholeWindow } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { crossfadeTiming } from "../ui/motion.ts";
import { iconSizes, space, useTheme } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import {
  VIEWER,
  clampElastic,
  clampTo,
  dismissProgress,
  dismisses,
  doubleTapZoom,
  dragMode,
  fitFrame,
  pageOffset,
  panLimit,
  photoCrop,
  pinchScale,
  resizeZoom,
  settlePage,
  viewerPages,
  zoomAbout,
} from "./photo-viewer-geometry.ts";
import type { DragMode, Frame, Point, Size, Zoom } from "./photo-viewer-geometry.ts";

/** One gallery entry with optional cached dimensions and a smaller opening image. */
export interface ViewerPhoto {
  readonly key: string;
  readonly uri: string | undefined;
  readonly preview?: string | undefined;
  readonly aspect?: number | undefined;
  readonly failed?: boolean | undefined;
  readonly name: string | undefined;
  readonly label: string;
}

/** Thumbnails in viewer order, with missing frames for offscreen photos. */
export type ThumbnailFrames = readonly (Frame | undefined)[];

/** Measures the thumbnail in window coordinates when it is still mounted. */
export function measureFrame(
  view: ViewInstance | null | undefined,
  radius: number,
): Promise<Frame | undefined> {
  return new Promise((resolve) => {
    if (view === null || view === undefined) {
      resolve(undefined);

      return;
    }

    view.measureInWindow((x, y, width, height) => {
      resolve(width > 0 && height > 0 ? { x, y, width, height, radius } : undefined);
    });
  });
}

const MOTION = {
  open: { duration: 380, dampingRatio: 1 },
  close: { duration: 340, dampingRatio: 1 },
  snap: { duration: 300, dampingRatio: 0.8 },
  page: { duration: 350, dampingRatio: 1 },
  zoom: { duration: 320, dampingRatio: 1 },
  chrome: { duration: 180 },
} as const;

const ORIENTATIONS = [
  "portrait",
  "portrait-upside-down",
  "landscape-left",
  "landscape-right",
] as const;

type Placed = readonly (Frame | null)[];

interface ViewerMotion {
  readonly screen: SharedValue<Size>;
  readonly frames: SharedValue<Placed | null>;
  readonly aspects: SharedValue<readonly number[]>;
  readonly open: SharedValue<number>;
  readonly current: SharedValue<number>;
  readonly pager: SharedValue<number>;
  readonly scale: SharedValue<number>;
  readonly panX: SharedValue<number>;
  readonly panY: SharedValue<number>;
  readonly dragX: SharedValue<number>;
  readonly dragY: SharedValue<number>;
  readonly closing: SharedValue<boolean>;
}

interface ViewerProps {
  photos: readonly ViewerPhoto[];
  start: number;
  thumbnails: ThumbnailFrames;
  measure: () => Promise<ThumbnailFrames>;
  onStandIn: (index: number | undefined) => void;
  onClosed: () => void;
}

/** Presents a paged, zoomable photo viewer above its source thumbnails. */
export function PhotoViewer(props: ViewerProps) {
  const [visible, setVisible] = useState(true);
  const afterDismiss = useRef<() => void>(undefined);
  const onDismiss = () => {
    props.onStandIn(undefined);
    props.onClosed();
    afterDismiss.current?.();
  };

  return (
    <Modal
      visible={visible}
      onDismiss={onDismiss}
      transparent
      animationType="none"
      presentationStyle="overFullScreen"
      supportedOrientations={ORIENTATIONS}
    >
      <LayoutModalBoundary>
        <SafeAreaProvider>
          <GestureHandlerRootView style={StyleSheet.absoluteFill}>
            <DarkScheme>
              <WholeWindow>
                <View pointerEvents={visible ? "auto" : "none"} style={StyleSheet.absoluteFill}>
                  <ViewerBody
                    {...props}
                    onClosed={() => setVisible(false)}
                    runAfterDismiss={(run) => {
                      afterDismiss.current = run;
                    }}
                  />
                </View>
              </WholeWindow>
            </DarkScheme>
          </GestureHandlerRootView>
        </SafeAreaProvider>
      </LayoutModalBoundary>
    </Modal>
  );
}

function ViewerBody({
  photos,
  start,
  thumbnails,
  measure,
  onStandIn,
  onClosed,
  runAfterDismiss,
}: ViewerProps & { runAfterDismiss: (run: () => void) => void }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const root = useRef<ViewInstance>(null);
  const origin = useRef<Point>({ x: 0, y: 0 });
  const opening = useRef({
    placed: false,
    sized: photos[start]?.uri === undefined || thumbnails[start] === undefined,
    begun: false,
  });
  const [index, setIndex] = useState(start);
  const [interactive, setInteractive] = useState(false);
  const [chromeShown, setChromeShown] = useState(true);
  const count = photos.length;

  const screen = useSharedValue<Size>({ width: 0, height: 0 });
  const frames = useSharedValue<Placed | null>(null);
  const aspects = useSharedValue<readonly number[]>(() => photos.map((photo) => photo.aspect ?? 0));
  const open = useSharedValue(0);
  const current = useSharedValue(start);
  const pager = useSharedValue(0);
  const scale = useSharedValue(1);
  const panX = useSharedValue(0);
  const panY = useSharedValue(0);
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const closing = useSharedValue(false);
  const motion: ViewerMotion = {
    screen,
    frames,
    aspects,
    open,
    current,
    pager,
    scale,
    panX,
    panY,
    dragX,
    dragY,
    closing,
  };
  const fade = useSharedValue(reduced ? 0 : 1);
  const chrome = useSharedValue(1);
  const mode = useSharedValue<DragMode | "none">("none");
  const pinching = useSharedValue(false);
  const zoomStart = useSharedValue<Zoom>({ scale: 1, x: 0, y: 0 });
  const focalStart = useSharedValue<Point>({ x: 0, y: 0 });
  const panStart = useSharedValue<Point>({ x: 0, y: 0 });
  const dragStart = useSharedValue<Point>({ x: 0, y: 0 });

  useMountEffect(() => {
    Keyboard.dismiss();
  });

  const setThumbnailFrames = (measured: ThumbnailFrames) => {
    frames.set(
      measured.map((frame) =>
        frame === undefined
          ? null
          : { ...frame, x: frame.x - origin.current.x, y: frame.y - origin.current.y },
      ),
    );
  };

  const remeasureThumbnails = () => {
    void measure().then(setThumbnailFrames, () => undefined);
  };

  const onOpened = () => {
    setInteractive(true);
    remeasureThumbnails();
  };

  const onOpenAnimationEnd = (finished?: boolean) => {
    "worklet";
    if (finished === true) scheduleOnRN(onOpened);
  };

  const openWhenReady = () => {
    const state = opening.current;

    if (state.begun || !state.placed || !state.sized) return;
    state.begun = true;

    if (reduced) {
      open.set(1);
      fade.set(withTiming(1, crossfadeTiming, onOpenAnimationEnd));

      return;
    }

    onStandIn(start);
    open.set(withSpring(1, MOTION.open, onOpenAnimationEnd));
  };

  const resize = (size: Size) => {
    "worklet";

    const before = screen.get();
    if (size.width === before.width && size.height === before.height) return;
    screen.set(size);
    if (before.width === 0 || before.height === 0 || closing.get()) return;

    const zoom = resizeZoom(aspects.get()[current.get()] ?? 0, before, size, {
      scale: scale.get(),
      x: panX.get(),
      y: panY.get(),
    });
    scale.set(zoom.scale);
    panX.set(zoom.x);
    panY.set(zoom.y);
    pager.set(0);
    dragX.set(0);
    dragY.set(0);
    mode.set("none");
    pinching.set(false);
  };

  const onViewerLayout = (width: number, height: number) => {
    scheduleOnUI(resize, { width, height });
    root.current?.measureInWindow((x, y) => {
      origin.current = { x, y };

      if (opening.current.placed) {
        remeasureThumbnails();
        return;
      }
      setThumbnailFrames(thumbnails);
      opening.current.placed = true;
      openWhenReady();
    });
  };

  const rememberAspect = (at: number, ratio: number) => {
    "worklet";

    const currentAspects = aspects.get();
    if (currentAspects[at] === ratio) return;
    const next = currentAspects.slice();
    next[at] = ratio;
    aspects.set(next);
  };

  const onPhotoReady = (at: number, ratio?: number) => {
    if (ratio !== undefined) scheduleOnUI(rememberAspect, at, ratio);
    if (at !== start) return;
    opening.current.sized = true;
    openWhenReady();
  };

  const onPageChanged = (next: number) => {
    setIndex(next);

    if (!reduced) onStandIn(next);
    remeasureThumbnails();
  };

  const fitted = () => {
    "worklet";

    return fitFrame(aspects.get()[current.get()] ?? 0, screen.get());
  };

  const onCloseAnimationEnd = (finished?: boolean) => {
    "worklet";

    if (finished === true) scheduleOnRN(onClosed);
  };

  const animateClose = (velocity: number) => {
    "worklet";

    closing.set(true);
    cancelAnimation(pager);
    cancelAnimation(scale);
    cancelAnimation(panX);
    cancelAnimation(panY);
    cancelAnimation(dragX);
    cancelAnimation(dragY);
    chrome.set(withTiming(0, MOTION.chrome));

    if (reduced) {
      fade.set(withTiming(0, crossfadeTiming, onCloseAnimationEnd));

      return;
    }

    open.set(withSpring(0, { ...MOTION.close, velocity }, onCloseAnimationEnd));
  };

  const close = () => {
    if (closing.get()) return;
    opening.current.begun = true;
    closing.set(true);
    setInteractive(false);
    void measure().then(
      (measured) => {
        setThumbnailFrames(measured);
        animateClose(0);
      },
      () => animateClose(0),
    );
  };

  const closeVelocity = (velocityX: number, velocityY: number) => {
    "worklet";

    const thumbnail = frames.get()?.[current.get()];

    if (thumbnail === undefined || thumbnail === null) return 0;
    const fit = fitted();
    const fromX = thumbnail.x + thumbnail.width / 2 - (fit.x + fit.width / 2 + dragX.get());
    const fromY = thumbnail.y + thumbnail.height / 2 - (fit.y + fit.height / 2 + dragY.get());
    const distance = Math.hypot(fromX, fromY);

    if (distance < 1) return 0;

    return -Math.max(0, (fromX * velocityX + fromY * velocityY) / distance) / distance;
  };

  const turnTo = (next: number, velocity: number) => {
    "worklet";

    const from = current.get();

    if (next !== from) {
      pager.set(pager.get() + (next - from) * (screen.get().width + VIEWER.pageGap));
      current.set(next);
      scale.set(1);
      panX.set(0);
      panY.set(0);
      scheduleOnRN(onPageChanged, next);
    }

    pager.set(withSpring(0, { ...MOTION.page, velocity }));
  };

  const zoomTo = (zoom: Zoom) => {
    "worklet";

    scale.set(withSpring(zoom.scale, MOTION.zoom));
    panX.set(withSpring(zoom.x, MOTION.zoom));
    panY.set(withSpring(zoom.y, MOTION.zoom));
  };

  const settleZoom = () => {
    "worklet";

    const now = scale.get();

    if (now <= 1) {
      zoomTo({ scale: 1, x: 0, y: 0 });

      return;
    }

    const target = Math.min(now, VIEWER.maxScale);
    const limit = panLimit(fitted(), target, screen.get());

    zoomTo({
      scale: target,
      x: clampTo((panX.get() * target) / now, limit.x),
      y: clampTo((panY.get() * target) / now, limit.y),
    });
  };

  const settleAxis = (value: SharedValue<number>, velocity: number, limit: number) => {
    "worklet";

    if (limit <= 0 || Math.abs(value.get()) > limit) {
      value.set(withSpring(clampTo(value.get(), limit), { ...MOTION.snap, velocity }));

      return;
    }

    value.set(withDecay({ velocity, clamp: [-limit, limit], rubberBandEffect: true }));
  };

  const pan = usePanGesture({
    enabled: interactive,
    maxPointers: 2,
    onActivate: (event) => {
      "worklet";

      const translation = { x: event.translationX, y: event.translationY };

      const chosen = pinching.get()
        ? "pan"
        : dragMode(scale.get(), translation, event.numberOfPointers, count);
      mode.set(chosen);
      if (chosen === "page") {
        cancelAnimation(pager);
        dragStart.set({ x: translation.x - pager.get(), y: translation.y });
      } else if (chosen === "dismiss") {
        cancelAnimation(dragX);
        cancelAnimation(dragY);
        dragStart.set({ x: translation.x - dragX.get(), y: translation.y - dragY.get() });
        scheduleOnRN(remeasureThumbnails);
      }
      panStart.set({ x: panX.get() - translation.x, y: panY.get() - translation.y });
    },
    onUpdate: (event) => {
      "worklet";

      const size = screen.get();
      const chosen = mode.get();

      if (chosen === "pan") {
        if (pinching.get()) {
          panStart.set({ x: panX.get() - event.translationX, y: panY.get() - event.translationY });

          return;
        }

        const limit = panLimit(fitted(), scale.get(), size);

        panX.set(clampElastic(panStart.get().x + event.translationX, limit.x, size.width));
        panY.set(clampElastic(panStart.get().y + event.translationY, limit.y, size.height));
      } else if (chosen === "page") {
        pager.set(
          pageOffset(event.translationX - dragStart.get().x, current.get(), count, size.width),
        );
      } else if (chosen === "dismiss") {
        dragX.set(event.translationX - dragStart.get().x);
        dragY.set(event.translationY - dragStart.get().y);
      }
    },
    onDeactivate: (event) => {
      "worklet";

      const chosen = mode.get();
      const size = screen.get();

      mode.set("none");

      if (chosen === "pan") {
        const limit = panLimit(fitted(), scale.get(), size);

        settleAxis(panX, event.velocityX, limit.x);
        settleAxis(panY, event.velocityY, limit.y);
      } else if (chosen === "page") {
        const next = event.canceled
          ? current.get()
          : settlePage(current.get(), pager.get(), event.velocityX, size.width, count);

        turnTo(next, event.velocityX);
      } else if (chosen === "dismiss") {
        if (!event.canceled && dismisses(dragY.get(), event.velocityY)) {
          scheduleOnRN(setInteractive, false);
          animateClose(closeVelocity(event.velocityX, event.velocityY));

          return;
        }

        dragX.set(withSpring(0, { ...MOTION.snap, velocity: event.velocityX }));
        dragY.set(withSpring(0, { ...MOTION.snap, velocity: event.velocityY }));
      }
    },
  });

  const pinch = usePinchGesture({
    enabled: interactive,
    onActivate: (event) => {
      "worklet";

      const chosen = mode.get();

      if (chosen === "page" || chosen === "dismiss") return;
      pinching.set(true);
      zoomStart.set({ scale: scale.get(), x: panX.get(), y: panY.get() });
      focalStart.set({ x: event.focalX, y: event.focalY });
    },
    onUpdate: (event) => {
      "worklet";

      if (!pinching.get()) return;
      const size = screen.get();
      const next = pinchScale(zoomStart.get().scale * event.scale);
      const offset = zoomAbout(
        zoomStart.get(),
        focalStart.get(),
        { x: event.focalX, y: event.focalY },
        next,
        { x: size.width / 2, y: size.height / 2 },
      );

      scale.set(next);
      panX.set(offset.x);
      panY.set(offset.y);
    },
    onDeactivate: () => {
      "worklet";

      if (!pinching.get()) return;
      pinching.set(false);
      settleZoom();
    },
  });

  const doubleTap = useTapGesture({
    enabled: interactive,
    numberOfTaps: 2,
    onDeactivate: (event) => {
      "worklet";

      if (event.canceled) return;

      if (scale.get() > VIEWER.zoomedPast) {
        zoomTo({ scale: 1, x: 0, y: 0 });

        return;
      }

      zoomTo(doubleTapZoom({ x: event.x, y: event.y }, fitted(), screen.get()));
    },
  });

  const singleTap = useTapGesture({
    enabled: interactive,
    onDeactivate: (event) => {
      "worklet";

      if (event.canceled) return;
      const show = chrome.get() < 0.5;

      chrome.set(withTiming(show ? 1 : 0, MOTION.chrome));
      scheduleOnRN(setChromeShown, show);
    },
  });

  const taps = useExclusiveGestures(doubleTap, singleTap);
  const gesture = useSimultaneousGestures(pinch, pan, taps);

  const rootStyle = useAnimatedStyle(() => ({ opacity: fade.get() }));

  const backdropStyle = useAnimatedStyle(() => {
    const away = dismissProgress(Math.abs(dragY.get()), screen.get().height);

    return { opacity: open.get() * (1 - Math.min(1, away * 2)) };
  });

  const chromeStyle = useAnimatedStyle(() => {
    const away = dismissProgress(Math.abs(dragY.get()), screen.get().height);

    return { opacity: chrome.get() * open.get() * (1 - Math.min(1, away * 4)) };
  });

  const goTo = (next: number) => {
    if (!interactive || next < 0 || next >= count) return;
    scheduleOnUI(turnTo, next, 0);
  };

  const photo = photos[index];
  const controlsVisible = chromeShown && interactive;

  return (
    <Animated.View
      ref={root}
      collapsable={false}
      accessibilityViewIsModal
      onAccessibilityEscape={close}
      onLayout={({ nativeEvent: { layout } }) => onViewerLayout(layout.width, layout.height)}
      style={[StyleSheet.absoluteFill, rootStyle]}
    >
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: theme.paper }, backdropStyle]}
      />
      <GestureDetector gesture={gesture}>
        <Animated.View
          accessible
          accessibilityRole={count > 1 ? "adjustable" : "image"}
          accessibilityLabel={photo?.label}
          accessibilityValue={
            count > 1 ? { text: `${String(index + 1)} of ${String(count)}` } : undefined
          }
          accessibilityActions={
            count > 1 ? [{ name: "increment" }, { name: "decrement" }] : undefined
          }
          onAccessibilityAction={({ nativeEvent }) =>
            goTo(nativeEvent.actionName === "increment" ? index + 1 : index - 1)
          }
          style={StyleSheet.absoluteFill}
        >
          {viewerPages(photos, index).map(({ photo: page, at }) => (
            <Page
              key={page.key}
              photo={page}
              at={at}
              motion={motion}
              selected={interactive && index === at}
              onReady={onPhotoReady}
            />
          ))}
        </Animated.View>
      </GestureDetector>
      <Animated.View
        pointerEvents={controlsVisible ? "box-none" : "none"}
        accessibilityElementsHidden={!controlsVisible}
        importantForAccessibility={controlsVisible ? "auto" : "no-hide-descendants"}
        style={[frame.chrome, { paddingTop: insets.top }, chromeStyle]}
      >
        <Bar justify="between">
          <GlassButton label="Close" systemImage="xmark" iconOnly onPress={close} />
          {photo === undefined ? null : (
            <PhotoActions
              photo={photo}
              onReply={(run) => {
                runAfterDismiss(run);
                close();
              }}
            />
          )}
        </Bar>
      </Animated.View>
    </Animated.View>
  );
}

function Page({
  photo,
  at,
  motion,
  selected,
  onReady,
}: {
  photo: ViewerPhoto;
  at: number;
  motion: ViewerMotion;
  selected: boolean;
  onReady: (at: number, aspect?: number) => void;
}) {
  const {
    screen,
    frames,
    aspects,
    open,
    current,
    pager,
    scale,
    panX,
    panY,
    dragX,
    dragY,
    closing,
  } = motion;
  const fit = useDerivedValue(() => fitFrame(aspects.get()[at] ?? 0, screen.get()));
  const layout = useAnimatedStyle(() => {
    const { x, y, width, height } = fit.get();
    return { left: x, top: y, width, height };
  });
  const crop = useDerivedValue(() =>
    photoCrop(fit.get(), frames.get()?.[at] ?? null, current.get() === at ? open.get() : 1),
  );

  const style = useAnimatedStyle(() => {
    const size = screen.get();
    const page = current.get();
    const shift = (at - page) * (size.width + VIEWER.pageGap) + pager.get();

    if (at !== page) {
      const settled = open.get() >= 1 && !closing.get() && dragX.get() === 0 && dragY.get() === 0;
      return {
        borderRadius: 0,
        opacity: settled ? 1 : 0,
        transform: [{ translateX: shift }, { translateY: 0 }, { scaleX: 1 }, { scaleY: 1 }],
      };
    }

    const placed = frames.get();
    const progress = open.get();
    const shown = crop.get();
    const shrink = 1 - VIEWER.dragShrink * dismissProgress(dragY.get(), size.height);
    const zoom = 1 + (scale.get() * shrink - 1) * progress;

    return {
      borderRadius: shown.radius,
      opacity: placed === null ? 0 : placed[at] == null ? progress : 1,
      transform: [
        { translateX: shown.x + (shift + panX.get() + dragX.get()) * progress },
        { translateY: shown.y + (panY.get() + dragY.get()) * progress },
        { scaleX: zoom * shown.widthScale },
        { scaleY: zoom * shown.heightScale },
      ],
    };
  });

  const image = useAnimatedStyle(() => ({
    transform: [{ scaleX: crop.get().imageX }, { scaleY: crop.get().imageY }],
  }));

  return (
    <Animated.View pointerEvents="none" style={[frame.photo, layout, style]}>
      <Animated.View style={[StyleSheet.absoluteFill, image]}>
        <PageImage photo={photo} selected={selected} onReady={(aspect) => onReady(at, aspect)} />
      </Animated.View>
    </Animated.View>
  );
}

function PageImage({
  photo,
  selected,
  onReady,
}: {
  photo: ViewerPhoto;
  selected: boolean;
  onReady: (aspect?: number) => void;
}) {
  const theme = useTheme();
  const [source, setSource] = useState<"preview" | "fallback" | "failed" | "fading" | "original">(
    "preview",
  );
  const opacity = useSharedValue(0);
  const originalStyle = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  const uri = source === "fallback" ? photo.uri : (photo.preview ?? photo.uri);

  if (photo.failed || source === "failed") {
    return (
      <View style={frame.center}>
        <Glyph name="photo.badge.exclamationmark" size="row" />
      </View>
    );
  }
  if (uri === undefined) {
    return (
      <View style={frame.center}>
        <Loader size={iconSizes.row} color={theme.secondaryLabel} />
      </View>
    );
  }
  return (
    <>
      {source === "original" ? null : (
        <Image
          source={{ uri }}
          resizeMode="cover"
          style={StyleSheet.absoluteFill}
          onLoad={(event) => {
            const { width, height } = event.nativeEvent.source;
            onReady(photo.aspect ?? (width > 0 && height > 0 ? width / height : undefined));
          }}
          onError={() => {
            if (uri !== photo.uri && photo.uri !== undefined) {
              setSource("fallback");
              return;
            }
            setSource("failed");
            onReady();
          }}
        />
      )}
      {photo.uri !== undefined && uri !== photo.uri && (source !== "preview" || selected) ? (
        <Animated.Image
          source={{ uri: photo.uri }}
          resizeMode="cover"
          style={[StyleSheet.absoluteFill, originalStyle]}
          onLoad={() => {
            setSource("fading");
            opacity.set(
              withTiming(1, crossfadeTiming, (finished) => {
                "worklet";
                if (finished) scheduleOnRN(setSource, "original");
              }),
            );
          }}
        />
      ) : null}
    </>
  );
}

function PhotoActions({
  photo,
  onReply,
}: {
  photo: ViewerPhoto;
  onReply: (run: () => void) => void;
}) {
  const reply = use(PhotoReply);
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const uri = photo.uri;
  const exported = { uri: uri ?? "", name: photo.name };
  const wasSaved = saved.has(photo.key);

  const share = () => {
    if (uri === undefined) return;
    void sharePhoto(exported).catch(() => {
      Alert.alert("Couldn't Share the Photo", "Try again.");
    });
  };

  const save = () => {
    if (uri === undefined || busy || wasSaved) return;
    setBusy(true);
    void savePhoto(exported).then(
      (outcome) => {
        setBusy(false);

        if (outcome === "denied") {
          Alert.alert(
            "Allow Nyte to Add Photos",
            "Turn on Photos for Nyte in Settings to save this photo.",
            [
              { text: "Cancel", style: "cancel" },
              { text: "Open Settings", onPress: () => void Linking.openSettings() },
            ],
          );

          return;
        }

        haptic("success");
        setSaved((current) => new Set(current).add(photo.key));
      },
      () => {
        setBusy(false);
        Alert.alert("Couldn't Save the Photo", "Try again.");
      },
    );
  };

  return (
    <View style={frame.actions}>
      {reply !== undefined && uri?.startsWith("file://") ? (
        <ReplyAction reply={reply} uri={uri} onReply={onReply} />
      ) : null}
      {uri !== undefined && canReadPhotoText(uri, photoAccess.liveTextSupported) ? (
        <GlassButton
          label="Live Text"
          systemImage="text.viewfinder"
          iconOnly
          onPress={() => {
            void photoAccess
              .showLiveText(uri)
              .catch(() => Alert.alert("Couldn’t Open Live Text", "Try again."));
          }}
        />
      ) : null}
      <GlassButton
        label="Share"
        systemImage="square.and.arrow.up"
        iconOnly
        disabled={uri === undefined}
        onPress={share}
      />
      <GlassButton
        label={wasSaved ? "Saved to Photos" : "Save to Photos"}
        systemImage={wasSaved ? "checkmark" : "square.and.arrow.down"}
        iconOnly
        disabled={uri === undefined || busy || wasSaved}
        onPress={save}
      />
    </View>
  );
}

function ReplyAction({
  reply,
  uri,
  onReply,
}: {
  reply: NonNullable<React.ContextType<typeof PhotoReply>>;
  uri: string;
  onReply: (run: () => void) => void;
}) {
  const available = useSyncExternalStore(reply.subscribe, reply.available);
  if (!available) return null;
  return (
    <GlassButton
      label="Add a copy to your reply and mark it up"
      systemImage="pencil.tip.crop.circle"
      iconOnly
      onPress={() =>
        onReply(() => {
          void reply
            .addCopy(() => prepareImage(uri), discardAttachment)
            .catch(() => {
              Alert.alert("Couldn’t Attach the Photo", "Try again.");
            });
        })
      }
    />
  );
}

const frame = StyleSheet.create({
  photo: { position: "absolute", overflow: "hidden" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  chrome: { position: "absolute", top: 0, left: 0, right: 0 },
  actions: { flexDirection: "row", gap: space.control },
});
