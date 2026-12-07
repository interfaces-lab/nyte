import { useRef, useState } from "react";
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
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDecay,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { savePhoto, sharePhoto } from "../media/photo-export.ts";
import { DarkScheme } from "../ui/dark-scheme.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { ViewportBottomOffset, Bar, WholeWindow } from "../ui/layout.tsx";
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
  lerpFrame,
  pageOffset,
  panLimit,
  pinchScale,
  scaleFrame,
  settlePage,
  zoomAbout,
} from "./photo-viewer-geometry.ts";
import type { DragMode, Frame, Point, Size, Zoom } from "./photo-viewer-geometry.ts";

/** One photo the viewer pages through. */
export interface ViewerPhoto {
  readonly key: string;
  /** The full image, or undefined while it loads. */
  readonly uri: string | undefined;
  /** The name it was sent with, used when it is shared or saved. */
  readonly name: string | undefined;
  /** What VoiceOver reads for it. */
  readonly label: string;
}

/** Where each photo's thumbnail is, in window coordinates; undefined where none is on screen. */
export type ThumbnailFrames = readonly (Frame | undefined)[];

/** Where `view` is on screen, as a thumbnail with `radius` corners, or undefined when it isn't laid out. */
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

/**
 * A message's photos full screen. The photo expands out of its thumbnail as the background dims,
 * or fades in where it has none on screen and under Reduce Motion. Pinch or double-tap to zoom,
 * drag to pan a zoomed photo, swipe sideways between photos, and drag down to put it back: it
 * follows the finger, and a long enough drag or a fling shrinks it into its thumbnail. A tap hides
 * the buttons. Every gesture runs on the UI thread.
 */
export function PhotoViewer(props: {
  photos: readonly ViewerPhoto[];
  start: number;
  thumbnails: ThumbnailFrames;
  /** Measures the thumbnails again, once the keyboard has gone and before shrinking into one. */
  measure: () => Promise<ThumbnailFrames>;
  /** The photo whose thumbnail the viewer stands in for, which its owner hides meanwhile. */
  onStandIn: (index: number | undefined) => void;
  onClosed: () => void;
}) {
  const [visible, setVisible] = useState(true);
  const dismiss = () => setVisible(false);
  const complete = () => {
    props.onStandIn(undefined);
    props.onClosed();
  };

  return (
    <Modal
      visible={visible}
      onDismiss={complete}
      transparent
      animationType="none"
      presentationStyle="overFullScreen"
      supportedOrientations={ORIENTATIONS}
    >
      <ViewportBottomOffset value={0}>
        <SafeAreaProvider>
          <GestureHandlerRootView style={StyleSheet.absoluteFill}>
            <DarkScheme>
              <WholeWindow>
                <View pointerEvents={visible ? "auto" : "none"} style={StyleSheet.absoluteFill}>
                  <ViewerBody {...props} onClosed={dismiss} />
                </View>
              </WholeWindow>
            </DarkScheme>
          </GestureHandlerRootView>
        </SafeAreaProvider>
      </ViewportBottomOffset>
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
}: {
  photos: readonly ViewerPhoto[];
  start: number;
  thumbnails: ThumbnailFrames;
  measure: () => Promise<ThumbnailFrames>;
  onStandIn: (index: number | undefined) => void;
  onClosed: () => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const root = useRef<ViewInstance>(null);
  const origin = useRef<Point>({ x: 0, y: 0 });
  const opening = useRef({ placed: false, sized: photos[start]?.uri === undefined, begun: false });
  const [index, setIndex] = useState(start);
  const [interactive, setInteractive] = useState(false);
  const [chromeShown, setChromeShown] = useState(true);
  const count = photos.length;

  const screen = useSharedValue<Size>({ width: 0, height: 0 });
  const frames = useSharedValue<Placed | null>(null);
  const aspects = useSharedValue<readonly number[]>(photos.map(() => 0));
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

  const placeFrames = (measured: ThumbnailFrames) => {
    frames.set(
      measured.map((frame) =>
        frame === undefined
          ? null
          : { ...frame, x: frame.x - origin.current.x, y: frame.y - origin.current.y },
      ),
    );
  };

  const remeasure = () => {
    void measure().then(placeFrames, () => undefined);
  };

  const opened = () => {
    setInteractive(true);
    remeasure();
  };

  const begin = () => {
    const state = opening.current;

    if (state.begun || !state.placed || !state.sized) return;
    state.begun = true;

    if (reduced) {
      open.set(1);
      fade.set(
        withTiming(1, crossfadeTiming, (finished) => {
          "worklet";

          if (finished === true) scheduleOnRN(opened);
        }),
      );

      return;
    }

    onStandIn(start);
    open.set(
      withSpring(1, MOTION.open, (finished) => {
        "worklet";

        if (finished === true) scheduleOnRN(opened);
      }),
    );
  };

  const place = (width: number, height: number) => {
    screen.set({ width, height });
    root.current?.measureInWindow((x, y) => {
      origin.current = { x, y };

      if (opening.current.placed) return;
      placeFrames(thumbnails);
      opening.current.placed = true;
      begin();
    });
  };

  const sized = (at: number, width: number, height: number) => {
    if (width <= 0 || height <= 0) return;
    aspects.set(aspects.get().map((aspect, page) => (page === at ? width / height : aspect)));

    if (at === start) {
      opening.current.sized = true;
      begin();
    }
  };

  const unsized = (at: number) => {
    if (at !== start) return;
    opening.current.sized = true;
    begin();
  };

  const turned = (next: number) => {
    setIndex(next);

    if (!reduced) onStandIn(next);
    remeasure();
  };

  const fitted = () => {
    "worklet";

    return fitFrame(aspects.get()[current.get()] ?? 0, screen.get());
  };

  const done = (finished?: boolean) => {
    "worklet";

    if (finished === true) scheduleOnRN(onClosed);
  };

  const finish = (velocity: number) => {
    "worklet";

    closing.set(true);
    chrome.set(withTiming(0, MOTION.chrome));

    if (reduced) {
      fade.set(withTiming(0, crossfadeTiming, done));

      return;
    }

    open.set(withSpring(0, { ...MOTION.close, velocity }, done));
  };

  const close = () => {
    if (closing.get()) return;
    closing.set(true);
    setInteractive(false);
    void measure().then(
      (measured) => {
        placeFrames(measured);
        finish(0);
      },
      () => finish(0),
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
      scheduleOnRN(turned, next);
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

      mode.set(
        pinching.get() ? "pan" : dragMode(scale.get(), translation, event.numberOfPointers, count),
      );
      panStart.set({ x: panX.get() - translation.x, y: panY.get() - translation.y });
      dragStart.set(translation);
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
          finish(closeVelocity(event.velocityX, event.velocityY));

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

  return (
    <Animated.View
      ref={root}
      collapsable={false}
      accessibilityViewIsModal
      onAccessibilityEscape={close}
      onLayout={(event) => place(event.nativeEvent.layout.width, event.nativeEvent.layout.height)}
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
          {photos.map((page, at) => (
            <Page
              key={page.key}
              photo={page}
              at={at}
              motion={motion}
              onSize={sized}
              onFailure={unsized}
            />
          ))}
        </Animated.View>
      </GestureDetector>
      <Animated.View
        pointerEvents={chromeShown && interactive ? "box-none" : "none"}
        accessibilityElementsHidden={!chromeShown}
        importantForAccessibility={chromeShown ? "auto" : "no-hide-descendants"}
        style={[frame.chrome, { paddingTop: insets.top }, chromeStyle]}
      >
        <Bar justify="between">
          <GlassButton label="Close" systemImage="xmark" iconOnly onPress={close} />
          {photo === undefined ? null : <PhotoActions photo={photo} />}
        </Bar>
      </Animated.View>
    </Animated.View>
  );
}

function Page({
  photo,
  at,
  motion,
  onSize,
  onFailure,
}: {
  photo: ViewerPhoto;
  at: number;
  motion: ViewerMotion;
  onSize: (at: number, width: number, height: number) => void;
  onFailure: (at: number) => void;
}) {
  const theme = useTheme();
  const [failed, setFailed] = useState(false);
  const { screen, frames, aspects, open, current, pager, scale, panX, panY, dragX, dragY } = motion;
  const closing = motion.closing;

  const style = useAnimatedStyle(() => {
    const size = screen.get();
    const page = current.get();
    const fit = fitFrame(aspects.get()[at] ?? 0, size);
    const shift = (at - page) * (size.width + VIEWER.pageGap) + pager.get();

    if (at !== page) {
      const settled = open.get() >= 1 && !closing.get() && dragX.get() === 0 && dragY.get() === 0;

      return {
        left: fit.x,
        top: fit.y,
        width: fit.width,
        height: fit.height,
        borderRadius: 0,
        opacity: settled ? 1 : 0,
        transform: [{ translateX: shift }, { translateY: 0 }, { scale: 1 }],
      };
    }

    const placed = frames.get();
    const thumbnail = placed?.[at] ?? null;
    const progress = open.get();
    const shown = lerpFrame(thumbnail ?? scaleFrame(fit, VIEWER.enterScale), fit, progress);
    const shrink = 1 - VIEWER.dragShrink * dismissProgress(dragY.get(), size.height);

    return {
      left: shown.x,
      top: shown.y,
      width: shown.width,
      height: shown.height,
      borderRadius: shown.radius,
      opacity: placed === null ? 0 : thumbnail === null ? progress : 1,
      transform: [
        { translateX: shift + (panX.get() + dragX.get()) * progress },
        { translateY: (panY.get() + dragY.get()) * progress },
        { scale: 1 + (scale.get() * shrink - 1) * progress },
      ],
    };
  });

  return (
    <Animated.View pointerEvents="none" style={[frame.photo, style]}>
      {photo.uri === undefined ? (
        <View style={frame.center}>
          <Loader size={iconSizes.row} color={theme.secondaryLabel} />
        </View>
      ) : failed ? (
        <View style={frame.center}>
          <Glyph name="photo.badge.exclamationmark" size="row" />
        </View>
      ) : (
        <Image
          source={{ uri: photo.uri }}
          resizeMode="cover"
          style={StyleSheet.absoluteFill}
          onLoad={(event) =>
            onSize(at, event.nativeEvent.source.width, event.nativeEvent.source.height)
          }
          onError={() => {
            setFailed(true);
            onFailure(at);
          }}
        />
      )}
    </Animated.View>
  );
}

function PhotoActions({ photo }: { photo: ViewerPhoto }) {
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

const frame = StyleSheet.create({
  photo: { position: "absolute", overflow: "hidden" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  chrome: { position: "absolute", top: 0, left: 0, right: 0 },
  actions: { flexDirection: "row", gap: space.control },
});
