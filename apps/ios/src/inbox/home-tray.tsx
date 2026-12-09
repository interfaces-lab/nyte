import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";
import {
  GestureDetector,
  useCompetingGestures,
  useExclusiveGestures,
  useLongPressGesture,
  usePanGesture,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { GlassLens } from "../ui/glass.tsx";
import { haptic } from "../ui/haptics.ts";
import { iconSizes, sizes, space, useTheme } from "../ui/theme.ts";

export interface HomeSection {
  readonly label: string;
  readonly icon: SFSymbol;
  readonly chosenIcon: SFSymbol;
}

export const TRAY_HEIGHT = sizes.target + space.control;

export const TRAY_SLOT = 86;

const LENS = { width: 66, height: 40, pressed: 1.22 } as const;
const SLOT = TRAY_SLOT;
const SETTLE = { stiffness: 650, damping: 42, mass: 1 } as const;
const PRESS = { stiffness: 420, damping: 26, mass: 1 } as const;
const STRETCH = { perSpeed: 1 / 2400, max: 0.45, follow: 0.25 } as const;
const ICON_FADE = { duration: 120 } as const;
const REST = {
  points: 0.1,
  pointsPerSecond: 1,
  stretch: 0.001,
  press: 0.01,
  pressPerSecond: 0.1,
} as const;
const DRAG_FROM = 4;
const LONG_PRESS_MS = 320;
const ANY_TAP_MS = 60_000;
const GAP_KEPT_PER_DRAG_SAMPLE = 0.6;
const FRAME_MS = 1000 / 60;

function slotCenter(index: number) {
  "worklet";
  return (index + 0.5) * SLOT;
}

/**
 * The bottom section picker. Preview and lens motion stay on the UI thread. An accepted release
 * requests navigation immediately, independently of the settling spring. Router acknowledgments
 * preserve newer preview state, and external selection replaces it without remounting the tray.
 */
export function HomeTray({
  sections,
  selected,
  active: activeProp,
  onOpenSidebar,
  onLongPress,
  onRequest,
}: {
  sections: readonly HomeSection[];
  selected: number;
  active?: boolean;
  onOpenSidebar?: () => void;
  onLongPress?: (index: number) => void;
  onRequest: (index: number) => void;
}) {
  const active = activeProp ?? true;
  const reduced = useReducedMotion();
  const count = sections.length;
  const width = SLOT * count;
  const [chosen, setChosen] = useState(selected);
  const accepted = useSharedValue(selected);
  const shown = useSharedValue(selected);
  const touching = useSharedValue(false);
  const offset = useSharedValue(0);
  const x = useSharedValue((selected + 0.5) * SLOT);
  const lastX = useSharedValue((selected + 0.5) * SLOT);
  const pressed = useSharedValue(0);
  const lastPressed = useSharedValue(0);
  const material = useSharedValue(false);
  const stretch = useSharedValue(1);
  const observing = useSharedValue(false);
  const intent = useSharedValue(0);
  const uiOwner = useSharedValue(0);
  const owner = useRef(0);
  const issued = useRef(new Set<number>());
  const latestIssued = useRef<number | undefined>(undefined);
  const lastSelected = useRef(selected);
  const enabled = useRef(active);
  const frameControl = useRef<ReturnType<typeof useFrameCallback> | null>(null);

  const slotAt = (at: number) => {
    "worklet";
    return Math.min(Math.max(Math.floor(at / SLOT), 0), count - 1);
  };

  const request = (next: number, revision: number, origin: number) => {
    if (!enabled.current || AppState.currentState !== "active" || origin !== owner.current) return;
    if (revision !== intent.get()) return;

    if (next === lastSelected.current) {
      issued.current.clear();
      latestIssued.current = undefined;
    } else {
      issued.current.add(next);
      latestIssued.current = next;
    }
    setChosen(next);
    onRequest(next);
  };

  const stopFrames = () => {
    if (!observing.get()) frameControl.current?.setActive(false);
  };

  const frameCallback = useFrameCallback((frame) => {
    if (!observing.get()) return;
    const elapsed = frame.timeSincePreviousFrame ?? FRAME_MS;
    const seconds = Math.max(elapsed / 1000, 0.001);
    const current = x.get();
    const speed = Math.abs(current - lastX.get()) / seconds;
    const pressure = pressed.get();
    const pressureSpeed = Math.abs(pressure - lastPressed.get()) / seconds;
    lastX.set(current);
    lastPressed.set(pressure);
    const target = 1 + Math.min(speed * STRETCH.perSpeed, STRETCH.max);
    const currentStretch = stretch.get();
    const follow = 1 - (1 - STRETCH.follow) ** (elapsed / FRAME_MS);
    const nextStretch = currentStretch + (target - currentStretch) * follow;
    stretch.set(nextStretch);

    if (
      !touching.get() &&
      Math.abs(pressure) < REST.press &&
      pressureSpeed < REST.pressPerSecond &&
      Math.abs(current - slotCenter(accepted.get())) < REST.points &&
      speed < REST.pointsPerSecond &&
      Math.abs(nextStretch - 1) < REST.stretch
    ) {
      cancelAnimation(x);
      cancelAnimation(pressed);
      const center = slotCenter(accepted.get());
      x.set(center);
      lastX.set(center);
      pressed.set(0);
      lastPressed.set(0);
      stretch.set(1);
      observing.set(false);
      scheduleOnRN(stopFrames);
    }
  }, false);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the imperative frame handle must exist before native gestures can begin
  useLayoutEffect(() => {
    frameControl.current = frameCallback;
    return () => {
      frameControl.current = null;
      frameCallback.setActive(false);
    };
  }, [frameCallback]);

  const startFrames = () => {
    if (enabled.current && observing.get()) frameControl.current?.setActive(true);
  };

  const wakeFrames = () => {
    "worklet";
    if (reduced || observing.get()) return;
    lastX.set(x.get());
    lastPressed.set(pressed.get());
    observing.set(true);
    scheduleOnRN(startFrames);
  };

  const settleOn = (index: number) => {
    "worklet";
    x.set(reduced ? slotCenter(index) : withSpring(slotCenter(index), SETTLE));
  };

  const tick = () => haptic("selection");

  const show = (index: number) => {
    "worklet";
    if (shown.get() === index) return;
    shown.set(index);
    scheduleOnRN(tick);
  };

  const commit = (index: number) => {
    "worklet";
    settleOn(index);
    accepted.set(index);
    const revision = intent.get() + 1;
    intent.set(revision);
    scheduleOnRN(request, index, revision, uiOwner.get());
  };

  const synchronize = (index: number, generation: number) => {
    "worklet";
    intent.set(intent.get() + 1);
    uiOwner.set(generation);
    accepted.set(index);
    shown.set(index);
    touching.set(false);
    observing.set(false);
    offset.set(0);
    pressed.set(0);
    lastPressed.set(0);
    material.set(false);
    stretch.set(1);
    const center = slotCenter(index);
    x.set(center);
    lastX.set(center);
  };

  const invalidate = useEffectEvent((index: number) => {
    owner.current += 1;
    issued.current.clear();
    latestIssued.current = undefined;
    setChosen(index);
    frameControl.current?.setActive(false);
    scheduleOnUI(synchronize, index, owner.current);
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reconciles router ownership with UI-thread gesture state
  useEffect(() => {
    if (lastSelected.current === selected) return;
    lastSelected.current = selected;

    if (issued.current.has(selected)) {
      if (latestIssued.current === selected) {
        issued.current.clear();
        latestIssued.current = undefined;
      } else issued.current.delete(selected);
      return;
    }
    invalidate(selected);
  }, [selected]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- drawer visibility owns whether gestures can dispatch navigation
  useEffect(() => {
    enabled.current = active;
    if (!active) invalidate(lastSelected.current);
  }, [active]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- app lifecycle owns cancellation and frame-observer cleanup
  useEffect(() => {
    if (owner.current > 0 || AppState.currentState !== "active") invalidate(lastSelected.current);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") invalidate(lastSelected.current);
    });
    return () => {
      subscription.remove();
      enabled.current = false;
      owner.current += 1;
      frameCallback.setActive(false);
      scheduleOnUI(() => {
        "worklet";
        material.set(false);
      });
    };
  }, [frameCallback, material]);

  const pan = usePanGesture({
    enabled: active && count > 1,
    minDistance: DRAG_FROM,
    onBegin: (event) => {
      "worklet";
      touching.set(true);
      material.set(true);
      wakeFrames();
      pressed.set(reduced ? 0 : withSpring(1, PRESS));
      const under = slotAt(event.x);
      show(under);
      settleOn(under);
    },
    onActivate: (event) => {
      "worklet";
      cancelAnimation(x);
      offset.set(x.get() - event.x);
    },
    onUpdate: (event) => {
      "worklet";
      offset.set(offset.get() * GAP_KEPT_PER_DRAG_SAMPLE);
      x.set(Math.min(Math.max(event.x + offset.get(), SLOT / 2), width - SLOT / 2));
      show(slotAt(event.x));
    },
    onDeactivate: (event) => {
      "worklet";
      if (!event.canceled) commit(shown.get());
    },
    onFinalize: (event) => {
      "worklet";
      touching.set(false);
      material.set(false);
      pressed.set(reduced ? 0 : withSpring(0, PRESS));
      if (!event.canceled) return;
      shown.set(accepted.get());
      settleOn(accepted.get());
    },
  });

  const triggerLongPress = (index: number, origin: number) => {
    if (!enabled.current || AppState.currentState !== "active" || origin !== owner.current) return;
    haptic("medium");
    onLongPress?.(index);
  };

  const longPress = useLongPressGesture({
    enabled: active && onLongPress !== undefined,
    minDuration: LONG_PRESS_MS,
    maxDistance: DRAG_FROM,
    onActivate: (event) => {
      "worklet";
      const under = slotAt(event.x);
      touching.set(false);
      material.set(false);
      pressed.set(reduced ? 0 : withSpring(0, PRESS));
      shown.set(accepted.get());
      settleOn(accepted.get());
      scheduleOnRN(triggerLongPress, under, uiOwner.get());
    },
  });

  const tap = useTapGesture({
    enabled: active && count > 1,
    maxDistance: DRAG_FROM,
    maxDuration: ANY_TAP_MS,
    onDeactivate: (event) => {
      "worklet";
      if (event.canceled) return;
      material.set(false);
      const under = slotAt(event.x);
      shown.set(under);
      commit(under);
    },
  });

  const dragOrHold = useCompetingGestures(pan, longPress);
  const gesture = useExclusiveGestures(dragOrHold, tap);

  const lens = useAnimatedStyle(() => {
    const grow = 1 + (LENS.pressed - 1) * pressed.get();
    const along = stretch.get();
    return {
      transform: [
        { translateX: x.get() - LENS.width / 2 },
        { scaleX: grow * along },
        { scaleY: grow / Math.sqrt(along) },
      ],
    };
  });

  const step = (by: number) => {
    scheduleOnUI(() => {
      "worklet";
      const next = Math.min(Math.max(accepted.get() + by, 0), count - 1);
      if (next === accepted.get()) return;
      shown.set(next);
      wakeFrames();
      commit(next);
    });
  };

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Section"
        accessibilityValue={{ text: sections[chosen]?.label ?? "" }}
        accessibilityActions={[
          { name: "increment" },
          { name: "decrement" },
          ...(onLongPress === undefined ? [] : [{ name: "quickMenu", label: "Show recent items" }]),
          ...(onOpenSidebar === undefined ? [] : [{ name: "openSidebar", label: "Open sidebar" }]),
        ]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "increment") step(1);
          else if (event.nativeEvent.actionName === "decrement") step(-1);
          else if (event.nativeEvent.actionName === "quickMenu") onLongPress?.(chosen);
          else if (event.nativeEvent.actionName === "openSidebar") onOpenSidebar?.();
        }}
        style={[frame.row, { width }]}
      >
        <GlassLens active={material} style={[frame.lens, lens]} />
        {sections.map((section, slotIndex) => (
          <TrayIcon
            key={section.label}
            section={section}
            slotIndex={slotIndex}
            shown={shown}
            reduced={reduced}
          />
        ))}
      </View>
    </GestureDetector>
  );
}

function TrayIcon({
  section,
  slotIndex,
  shown,
  reduced,
}: {
  section: HomeSection;
  slotIndex: number;
  shown: SharedValue<number>;
  reduced: boolean;
}) {
  const theme = useTheme();

  const chosenLayer = useAnimatedStyle(() => {
    const on = shown.get() === slotIndex ? 1 : 0;

    return { opacity: reduced ? on : withTiming(on, ICON_FADE) };
  });

  const plainLayer = useAnimatedStyle(() => {
    const off = shown.get() === slotIndex ? 0 : 1;

    return { opacity: reduced ? off : withTiming(off, ICON_FADE) };
  });

  return (
    <View style={frame.slot} pointerEvents="none">
      <Animated.View style={[frame.layer, plainLayer]}>
        <SymbolView
          name={section.icon}
          size={iconSizes.navigation}
          weight="semibold"
          tintColor={theme.secondaryLabel}
        />
      </Animated.View>
      <Animated.View style={[frame.layer, chosenLayer]}>
        <SymbolView
          name={section.chosenIcon}
          size={iconSizes.navigation}
          weight="semibold"
          tintColor={theme.label}
        />
      </Animated.View>
    </View>
  );
}

const frame = StyleSheet.create({
  row: { flexDirection: "row", alignSelf: "center", height: sizes.target, alignItems: "center" },
  slot: { flex: 1, alignItems: "center", justifyContent: "center", height: sizes.target },
  layer: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  lens: {
    start: 0,
    top: (sizes.target - LENS.height) / 2,
    width: LENS.width,
    height: LENS.height,
  },
});
