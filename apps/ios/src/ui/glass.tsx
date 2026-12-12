import { useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";
import { GlassView } from "expo-glass-effect";
import type { GlassViewProps } from "expo-glass-effect";
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  withTiming,
} from "react-native-reanimated";
import type { AnimatedStyle, SharedValue } from "react-native-reanimated";
import { radii, sizes, space, useForcedScheme, useTheme } from "./theme.ts";

const MATERIALIZE_SECONDS = 0.16;
const LENS_MATERIAL_MS = 120;

/** The space `GlassTitle` adds on each side of its title. */
export const GLASS_TITLE_INSET = space.gutter;

const AnimatedGlassView = Animated.createAnimatedComponent(GlassView);

let reduceTransparency = false;
const listeners = new Set<() => void>();
let subscription: ReturnType<typeof AccessibilityInfo.addEventListener> | undefined;

function subscribeReduceTransparency(onChange: () => void): () => void {
  listeners.add(onChange);
  if (subscription === undefined) {
    const publish = (enabled: boolean) => {
      if (enabled === reduceTransparency) return;
      reduceTransparency = enabled;
      for (const notify of listeners) notify();
    };
    const current = AccessibilityInfo.addEventListener("reduceTransparencyChanged", publish);
    subscription = current;
    AccessibilityInfo.isReduceTransparencyEnabled().then(
      (enabled) => {
        if (current === subscription) publish(enabled);
      },
      () => undefined,
    );
  }

  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0) {
      subscription?.remove();
      subscription = undefined;
    }
  };
}

/** Expo handles platform fallback. The user's transparency setting controls our opaque fills. */
export function useReduceTransparency(): boolean {
  return useSyncExternalStore(subscribeReduceTransparency, () => reduceTransparency);
}

/** Composer materials share a fill, while the menu and attachment shape animate the effect itself. */
export function GlassSurface(
  props:
    | { variant?: "capsule" | "compact" | "menu"; suppressed?: boolean; children: ReactNode }
    | {
        variant: "morph";
        materialized: boolean;
        style: StyleProp<AnimatedStyle<StyleProp<ViewStyle>>>;
        pointerEvents: "box-none" | "none";
        children: ReactNode;
      },
) {
  const theme = useTheme();
  const forcedScheme = useForcedScheme();
  const opaque = useReduceTransparency();
  const reduced = useReducedMotion();
  const [laidOut, setLaidOut] = useState(false);
  const fill = opaque && { backgroundColor: theme.elevated, boxShadow: theme.elevatedShadow };

  if (props.variant === "morph") {
    return (
      <AnimatedGlassView
        glassEffectStyle={{
          style: props.materialized && !opaque ? "regular" : "none",
          animate: !reduced && !opaque,
          animationDuration: MATERIALIZE_SECONDS,
        }}
        isInteractive
        colorScheme={forcedScheme ?? "auto"}
        pointerEvents={props.pointerEvents}
        style={[surface.morph, fill, props.style]}
      >
        {props.children}
      </AnimatedGlassView>
    );
  }

  if (props.variant === "menu") {
    return (
      <GlassView
        glassEffectStyle={{
          style: laidOut && !opaque ? "regular" : "none",
          animate: !reduced && !opaque,
          animationDuration: MATERIALIZE_SECONDS,
        }}
        colorScheme={forcedScheme ?? "auto"}
        onLayout={laidOut ? undefined : () => setLaidOut(true)}
        style={[surface.menu, fill]}
      >
        {laidOut ? props.children : null}
      </GlassView>
    );
  }

  const corners = props.variant === "compact" ? surface.pill : surface.expanded;
  // WARNING: keep the input beside the backdrop so UIKit never reparents RCTUITextView as the effect changes.
  return (
    <View style={[surface.capsule, corners, !props.suppressed && fill]}>
      <GlassView
        glassEffectStyle={opaque || props.suppressed ? "none" : "regular"}
        colorScheme={forcedScheme ?? "auto"}
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, corners]}
      />
      {props.children}
    </View>
  );
}

/**
 * The glass capsule a screen's title sits in, in the middle of the navigation bar, so the title
 * stays readable over the content that scrolls under the bar. It isn't a control, so it doesn't
 * bulge under a finger. Under Reduce Transparency it is a solid fill.
 */
export function GlassTitle({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const forcedScheme = useForcedScheme();
  const opaque = useReduceTransparency();

  return (
    <GlassView
      glassEffectStyle={opaque ? "none" : "regular"}
      colorScheme={forcedScheme ?? "auto"}
      style={[
        surface.title,
        opaque && { backgroundColor: theme.elevated, boxShadow: theme.elevatedShadow },
      ]}
    >
      {children}
    </GlassView>
  );
}

/**
 * The glass lens on the bottom tray's chosen icon. It slides, grows under a finger and stretches
 * with speed through the animated `style`. Its mounted surface is glass during a press or drag.
 * Release starts the matte transition immediately, independently of the motion springs.
 * Under Reduce Transparency it remains a solid fill.
 */
export function GlassLens({
  active,
  style,
}: {
  active: SharedValue<boolean>;
  style: StyleProp<AnimatedStyle<StyleProp<ViewStyle>>>;
}) {
  const theme = useTheme();
  const forcedScheme = useForcedScheme();
  const opaque = useReduceTransparency();
  const reduced = useReducedMotion();
  const material = useAnimatedProps<GlassViewProps>(() => ({
    glassEffectStyle: {
      style: active.get() && !opaque ? "regular" : "none",
      animate: !reduced && !opaque,
      animationDuration: LENS_MATERIAL_MS / 1000,
    },
  }));
  const matte = useAnimatedStyle(() => {
    const backgroundColor = active.get() && !opaque ? "transparent" : theme.opaqueCard;
    return {
      backgroundColor:
        reduced || opaque
          ? backgroundColor
          : withTiming(backgroundColor, { duration: LENS_MATERIAL_MS }),
    };
  });

  return (
    <AnimatedGlassView
      glassEffectStyle="none"
      animatedProps={material}
      colorScheme={forcedScheme ?? "auto"}
      pointerEvents="none"
      style={[surface.lens, matte, style]}
    />
  );
}

const surface = StyleSheet.create({
  capsule: {
    minHeight: sizes.target,
    minWidth: sizes.target,
    justifyContent: "center",
  },
  pill: { borderRadius: radii.capsule, borderCurve: "circular" },
  expanded: { borderRadius: radii.group, borderCurve: "continuous" },
  menu: { flex: 1, borderRadius: radii.group, borderCurve: "continuous" },
  title: {
    paddingInline: GLASS_TITLE_INSET,
    paddingBlock: space.control,
    borderRadius: radii.capsule,
    borderCurve: "continuous",
  },
  morph: { position: "absolute", overflow: "hidden", borderCurve: "continuous" },
  lens: { position: "absolute", borderRadius: radii.capsule, borderCurve: "continuous" },
});
