import { useEffect, useEffectEvent, useRef } from "react";
import { AppState, StyleSheet, View } from "react-native";
import {
  GestureDetector,
  useCompetingGestures,
  useExclusiveGestures,
  useHoverGesture,
  useLongPressGesture,
  usePanGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { SymbolView } from "expo-symbols";
import { INBOX_TABS, CHATS_TAB_INDEX } from "./inbox-navigation.ts";
import { GlassLens } from "../ui/glass.tsx";
import { haptic } from "../ui/haptics.ts";
import { runKeyCommand } from "../ui/key-commands.ts";
import type { RunState } from "../ui/run-state.ts";
import { NotificationDot } from "../ui/notification-dot.tsx";
import { iconSizes, sizes, useTheme } from "../ui/theme.ts";
import { slotAt, slotCenter, TRAY_SLOT } from "./tray-geometry.ts";

interface TrayNotification {
  readonly waiting: number;
  readonly status: RunState;
}

export const TRAY_HEIGHT = sizes.target;

const LENS = { width: 66, height: 40, pressed: 1.22 } as const;

const SETTLE = { stiffness: 650, damping: 42, mass: 1 } as const;
const PRESS = { stiffness: 420, damping: 26, mass: 1 } as const;
const ICON_FADE = { duration: 120 } as const;
const DRAG_FROM = 10;
const LONG_PRESS_MS = 360;
const MAX_STRETCH = 0.22;
const STRETCH_SPEED = 4000;

/**
 * The bottom section picker. Preview and lens motion stay on the UI thread. An accepted release
 * requests navigation immediately, independently of the settling spring. Router acknowledgments
 * preserve newer preview state, and external selection replaces it without remounting the tray.
 */
export function HomeTray({
  selected,
  active,
  activity,
  onLongPress,
  onOpenSidebar,
  onRequest,
}: {
  selected: number;
  active: boolean;
  activity?: TrayNotification;
  onLongPress: (index: number) => void;
  onOpenSidebar?: () => void;
  onRequest: (index: number) => void;
}) {
  const reduced = useReducedMotion();
  const count = INBOX_TABS.length;
  const width = TRAY_SLOT * count;
  const accepted = useSharedValue(selected);
  const shown = useSharedValue(selected);
  const hovered = useSharedValue(-1);
  const x = useSharedValue(slotCenter(selected));
  const pressed = useSharedValue(0);
  const material = useSharedValue(false);
  const stretch = useSharedValue(1);
  const intent = useSharedValue(0);
  const uiOwner = useSharedValue(0);
  const owner = useRef(0);
  const issued = useRef(new Set<number>());
  const latestIssued = useRef<number | undefined>(undefined);
  const lastSelected = useRef(selected);
  const enabled = useRef(active);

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

    onRequest(next);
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

  const commit = (index: number, tapped = false) => {
    "worklet";
    if (tapped) {
      if (index !== accepted.get()) scheduleOnRN(tick);
      shown.set(index);
      settleOn(index);
    } else {
      show(index);
    }
    accepted.set(index);
    const revision = intent.get() + 1;
    intent.set(revision);
    scheduleOnRN(request, index, revision, uiOwner.get());
  };

  const synchronize = (index: number, generation: number) => {
    "worklet";
    intent.set(intent.get() + 1);
    uiOwner.set(generation);
    hovered.set(-1);
    accepted.set(index);
    shown.set(index);
    pressed.set(0);
    material.set(false);
    stretch.set(1);
    x.set(slotCenter(index));
  };

  const invalidate = useEffectEvent((index: number) => {
    owner.current += 1;
    issued.current.clear();
    latestIssued.current = undefined;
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

  // oxlint-disable-next-line nyte-code/no-direct-effect -- cancel a touch when iOS interrupts the app
  useEffect(() => {
    if (owner.current > 0 || AppState.currentState !== "active") invalidate(lastSelected.current);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") invalidate(lastSelected.current);
    });
    return () => {
      subscription.remove();
      enabled.current = false;
      owner.current += 1;
    };
  }, []);

  const release = () => {
    "worklet";
    material.set(false);
    pressed.set(reduced ? 0 : withSpring(0, PRESS));
    stretch.set(reduced ? 1 : withSpring(1, SETTLE));
    shown.set(accepted.get());
    settleOn(accepted.get());
  };

  const drag = usePanGesture({
    enabled: active,
    activeOffsetX: [-DRAG_FROM, DRAG_FROM],
    failOffsetY: [-DRAG_FROM, DRAG_FROM],
    maxPointers: 1,
    onBegin: (event) => {
      "worklet";
      hovered.set(-1);
      material.set(true);
      pressed.set(reduced ? 0 : withSpring(1, PRESS));
      const under = slotAt(event.x, count);
      shown.set(under);
      settleOn(under);
    },
    onActivate: () => {
      "worklet";
      if (shown.get() !== accepted.get()) scheduleOnRN(tick);
    },
    onUpdate: (event) => {
      "worklet";
      if (!material.get()) return;
      const next = slotAt(event.x, count, shown.get());
      show(next);
      x.set(
        reduced
          ? slotCenter(next)
          : Math.min(Math.max(event.x, slotCenter(0)), slotCenter(count - 1)),
      );
      if (!reduced) {
        stretch.set(1 + Math.min(MAX_STRETCH, Math.abs(event.velocityX) / STRETCH_SPEED));
      }
    },
    onDeactivate: (event) => {
      "worklet";
      if (event.canceled || !material.get()) return;
      if (event.y < -sizes.target || event.y > sizes.target * 2) return;
      commit(slotAt(event.x, count, shown.get()));
    },
    onFinalize: () => {
      "worklet";
      release();
    },
  });

  const triggerLongPress = (index: number, origin: number) => {
    if (!enabled.current || AppState.currentState !== "active" || origin !== owner.current) return;
    haptic("medium");
    onLongPress(index);
  };

  const hold = useLongPressGesture({
    enabled: active,
    minDuration: LONG_PRESS_MS,
    maxDistance: DRAG_FROM,
    onActivate: (event) => {
      "worklet";
      release();
      scheduleOnRN(triggerLongPress, slotAt(event.x, count), uiOwner.get());
    },
  });

  const tap = useTapGesture({
    enabled: active,
    maxDistance: DRAG_FROM,
    onDeactivate: (event) => {
      "worklet";
      if (event.canceled) return;
      commit(slotAt(event.x, count), true);
    },
  });

  const hover = useHoverGesture({
    enabled: active,
    onActivate: (event) => {
      "worklet";
      if (!material.get()) hovered.set(slotAt(event.x, count));
    },
    onUpdate: (event) => {
      "worklet";
      if (!material.get()) hovered.set(slotAt(event.x, count));
    },
    onFinalize: () => {
      "worklet";
      hovered.set(-1);
    },
  });

  const dragOrHold = useCompetingGestures(drag, hold);
  const touch = useExclusiveGestures(dragOrHold, tap);
  const gesture = useSimultaneousGestures(touch, hover);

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

  return (
    <GestureDetector gesture={gesture}>
      <View style={[frame.row, { width }]} accessibilityElementsHidden={!active}>
        <GlassLens active={material} style={[frame.lens, lens]} />
        <View collapsable={false} style={frame.tabs} accessibilityRole="tabbar">
          {INBOX_TABS.map(({ section }, slotIndex) => {
            const notification = slotIndex === CHATS_TAB_INDEX ? activity : undefined;
            return (
              <View
                key={section.label}
                style={frame.slot}
                accessible
                accessibilityRole="button"
                accessibilityLabel={tabLabel(section.label, notification)}
                accessibilityState={{ selected: selected === slotIndex }}
                onAccessibilityTap={() => {
                  if (active) scheduleOnUI(commit, slotIndex, true);
                }}
                accessibilityActions={[
                  { name: "quickMenu", label: "Show recent items" },
                  ...(onOpenSidebar && selected === slotIndex
                    ? [
                        { name: "sidebar", label: "Open sidebar" },
                        { name: "search", label: "Search chats and commands" },
                      ]
                    : []),
                ]}
                onAccessibilityAction={({ nativeEvent }) => {
                  if (!active) return;
                  if (nativeEvent.actionName === "quickMenu") onLongPress(slotIndex);
                  if (nativeEvent.actionName === "sidebar") onOpenSidebar?.();
                  if (nativeEvent.actionName === "search") runKeyCommand("palette");
                }}
              >
                <TrayIcon
                  section={section}
                  slotIndex={slotIndex}
                  shown={shown}
                  hovered={hovered}
                  reduced={reduced}
                  notification={notification}
                />
              </View>
            );
          })}
        </View>
      </View>
    </GestureDetector>
  );
}

function tabLabel(label: string, notification: TrayNotification | undefined) {
  if (notification === undefined) return label;
  if (notification.waiting > 0) {
    return notification.waiting === 1
      ? `${label}, 1 chat needs you`
      : `${label}, ${String(notification.waiting)} chats need you`;
  }
  if (notification.status === "failed") return `${label}, failed`;
  if (notification.status === "working") return `${label}, working`;
  return label;
}

function TrayIcon({
  section,
  slotIndex,
  shown,
  hovered,
  reduced,
  notification,
}: {
  section: (typeof INBOX_TABS)[number]["section"];
  slotIndex: number;
  shown: SharedValue<number>;
  hovered: SharedValue<number>;
  reduced: boolean;
  notification?: TrayNotification;
}) {
  const theme = useTheme();

  const highlight = useDerivedValue(() => {
    const on = shown.get() === slotIndex || hovered.get() === slotIndex ? 1 : 0;
    return reduced ? on : withTiming(on, ICON_FADE);
  });
  const chosenLayer = useAnimatedStyle(() => ({ opacity: highlight.get() }));
  const plainLayer = useAnimatedStyle(() => ({ opacity: 1 - highlight.get() }));

  return (
    <View style={frame.icon} pointerEvents="none" accessibilityElementsHidden>
      <Animated.View style={[frame.layer, plainLayer]}>
        <SymbolView
          name={section.icon}
          size={iconSizes.navigation}
          weight="medium"
          tintColor={theme.secondaryLabel}
        />
      </Animated.View>
      <Animated.View style={[frame.layer, chosenLayer]}>
        <SymbolView
          name={section.chosenIcon}
          size={iconSizes.navigation}
          weight="medium"
          tintColor={theme.label}
        />
      </Animated.View>
      {notification !== undefined && notification.waiting > 0 ? <NotificationDot symbol /> : null}
    </View>
  );
}

const frame = StyleSheet.create({
  row: { flexDirection: "row", alignSelf: "center", height: sizes.target, alignItems: "center" },
  tabs: { ...StyleSheet.absoluteFill, flexDirection: "row" },
  slot: { flex: 1, alignItems: "center", justifyContent: "center", height: sizes.target },
  icon: { width: iconSizes.navigation, height: iconSizes.navigation },
  layer: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  lens: {
    start: 0,
    top: (sizes.target - LENS.height) / 2,
    width: LENS.width,
    height: LENS.height,
  },
});
