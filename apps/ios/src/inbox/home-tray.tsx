import { useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  GestureDetector,
  useExclusiveGestures,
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
import { scheduleOnRN } from "react-native-worklets";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { GlassLens } from "../ui/glass.tsx";
import { haptic } from "../ui/haptics.ts";
import { iconSizes, sizes, space, useTheme } from "../ui/theme.ts";

export interface HomeSection {
  readonly label: string;
  readonly icon: SFSymbol;
  /** The symbol while the section is chosen. */
  readonly chosenIcon: SFSymbol;
}

/** How much room the tray takes above the home indicator. */
export const TRAY_HEIGHT = sizes.target + space.control;

const LENS = { width: 66, height: 40, pressed: 1.22 } as const;

const SLOT = 86;

const SETTLE = { stiffness: 650, damping: 42, mass: 1 } as const;

const PRESS = { stiffness: 420, damping: 26, mass: 1 } as const;

const STRETCH = { perSpeed: 1 / 2400, max: 0.45, follow: 0.25 } as const;

const ICON_FADE = { duration: 120 } as const;

const LANDED = { points: 1, pointsPerSecond: 40 } as const;

const NONE = -1;

const DRAG_FROM = 4;

const ANY_TAP_MS = 60_000;

const GAP_KEPT_PER_DRAG_SAMPLE = 0.6;

const FRAME_MS = 1000 / 60;

/**
 * The plain row of icons at the bottom of every screen, one per section of the app, with a glass
 * lens on the chosen one. A finger lands and the lens grows and moves to the icon under it; sliding along the row
 * carries the lens with the finger, with a tick of haptics on each icon it crosses. Letting go
 * settles the lens on that icon, and once it lands the section is asked for, so the page never
 * holds up the lens. Under Reduce Motion the lens moves without stretch or bounce.
 * VoiceOver adjusts the row a section at a time.
 */
export function HomeTray({
  sections,
  initial,
  onRequest,
}: {
  sections: readonly HomeSection[];
  initial: number;
  /** Called once the lens has landed on a section other than the last one asked for. */
  onRequest: (index: number) => void;
}) {
  const reduced = useReducedMotion();
  const count = sections.length;
  const slot = SLOT;
  const width = slot * count;
  const [chosen, setChosen] = useState(initial);
  const accepted = useSharedValue(initial);
  const shown = useSharedValue(initial);
  const pending = useSharedValue(NONE);
  const touching = useSharedValue(false);
  const offset = useSharedValue(0);
  const x = useSharedValue((initial + 0.5) * SLOT);
  const lastX = useSharedValue((initial + 0.5) * SLOT);
  const pressed = useSharedValue(0);
  const stretch = useSharedValue(1);

  const slotCenter = (slotIndex: number) => {
    "worklet";

    return (slotIndex + 0.5) * slot;
  };

  const slotAt = (at: number) => {
    "worklet";

    return Math.min(Math.max(Math.floor(at / slot), 0), count - 1);
  };

  const settleOn = (slotIndex: number) => {
    "worklet";

    x.set(reduced ? slotCenter(slotIndex) : withSpring(slotCenter(slotIndex), SETTLE));
  };

  const tick = () => haptic("selection");

  const show = (slotIndex: number) => {
    "worklet";

    if (shown.get() === slotIndex) return;
    shown.set(slotIndex);
    scheduleOnRN(tick);
  };

  const commit = (slotIndex: number) => {
    "worklet";

    settleOn(slotIndex);
    if (slotIndex === accepted.get()) return;
    accepted.set(slotIndex);
    pending.set(slotIndex);
  };

  const request = (next: number) => {
    setChosen(next);
    onRequest(next);
  };

  const pan = usePanGesture({
    enabled: count > 1,
    minDistance: DRAG_FROM,
    onBegin: (event) => {
      "worklet";

      touching.set(true);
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
      x.set(Math.min(Math.max(event.x + offset.get(), slot / 2), width - slot / 2));
      show(slotAt(event.x));
    },
    onDeactivate: (event) => {
      "worklet";

      if (event.canceled) return;
      commit(shown.get());
    },
    onFinalize: (event) => {
      "worklet";

      touching.set(false);
      pressed.set(reduced ? 0 : withSpring(0, PRESS));

      if (!event.canceled) return;
      shown.set(accepted.get());
      settleOn(accepted.get());
    },
  });

  const tap = useTapGesture({
    enabled: count > 1,
    maxDistance: DRAG_FROM,
    maxDuration: ANY_TAP_MS,
    onDeactivate: (event) => {
      "worklet";

      if (event.canceled) return;
      const under = slotAt(event.x);
      shown.set(under);
      commit(under);
    },
  });

  const gesture = useExclusiveGestures(pan, tap);

  useFrameCallback((frame) => {
    const elapsed = frame.timeSincePreviousFrame ?? FRAME_MS;
    const current = x.get();
    const speed = Math.abs(current - lastX.get()) / Math.max(elapsed / 1000, 0.001);

    if (current !== lastX.get()) lastX.set(current);

    const waiting = pending.get();

    if (
      waiting !== NONE &&
      !touching.get() &&
      Math.abs(current - slotCenter(waiting)) < LANDED.points &&
      speed < LANDED.pointsPerSecond
    ) {
      pending.set(NONE);
      scheduleOnRN(request, waiting);
    }

    const target = reduced ? 1 : 1 + Math.min(speed * STRETCH.perSpeed, STRETCH.max);
    const now = stretch.get();

    if (Math.abs(target - now) < 0.001) {
      if (now !== target) stretch.set(target);

      return;
    }

    const follow = 1 - (1 - STRETCH.follow) ** (elapsed / FRAME_MS);
    stretch.set(now + (target - now) * follow);
  });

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
    const next = Math.min(Math.max(chosen + by, 0), count - 1);

    if (next === chosen) return;
    shown.set(next);
    accepted.set(next);
    settleOn(next);
    request(next);
  };

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Section"
        accessibilityValue={{ text: sections[chosen]?.label ?? "" }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(event) =>
          step(event.nativeEvent.actionName === "increment" ? 1 : -1)
        }
        style={[frame.row, { width }]}
      >
        <GlassLens style={[frame.lens, lens]} />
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
          size={iconSizes.button}
          weight="semibold"
          tintColor={theme.secondaryLabel}
        />
      </Animated.View>
      <Animated.View style={[frame.layer, chosenLayer]}>
        <SymbolView
          name={section.chosenIcon}
          size={iconSizes.button}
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
