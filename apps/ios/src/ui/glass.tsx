import { useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";
import { GlassView } from "expo-glass-effect";
import Animated, { useReducedMotion } from "react-native-reanimated";
import type { AnimatedStyle } from "react-native-reanimated";
import { radii, sizes, useForcedScheme, useTheme } from "./theme.ts";

const MATERIALIZE_SECONDS = 0.16;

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

export function useReduceTransparency(): boolean {
  return useSyncExternalStore(subscribeReduceTransparency, () => reduceTransparency);
}

export function GlassSurface(
  props:
    | { variant?: "capsule" | "compact" | "menu"; suppressed?: boolean; children: ReactNode }
    | { variant: "card"; shown?: boolean; children: ReactNode }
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
        tintColor={opaque ? undefined : theme.glassTint}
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
        tintColor={opaque ? undefined : theme.glassTint}
        colorScheme={forcedScheme ?? "auto"}
        onLayout={laidOut ? undefined : () => setLaidOut(true)}
        style={[surface.menu, fill]}
      >
        {laidOut ? props.children : null}
      </GlassView>
    );
  }

  if (props.variant === "card") {
    return (
      <GlassView
        glassEffectStyle={{
          style: laidOut && props.shown !== false && !opaque ? "regular" : "none",
          animate: !opaque,
          animationDuration: MATERIALIZE_SECONDS,
        }}
        tintColor={opaque ? undefined : theme.glassTint}
        isInteractive
        colorScheme={forcedScheme ?? "auto"}
        onLayout={laidOut ? undefined : () => setLaidOut(true)}
        style={[surface.card, fill]}
      >
        {props.children}
      </GlassView>
    );
  }

  const corners = props.variant === "compact" ? surface.pill : surface.expanded;
  // WARNING: strict-dom elements are position static and paint under the backdrop unless a positioned View holds them.
  return (
    <View style={[surface.capsule, corners, !props.suppressed && fill]}>
      <GlassView
        glassEffectStyle={opaque || props.suppressed ? "none" : "regular"}
        tintColor={opaque || props.suppressed ? undefined : theme.glassTint}
        colorScheme={forcedScheme ?? "auto"}
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, corners]}
      />
      <View>{props.children}</View>
    </View>
  );
}

export function GlassDisc({
  diameter,
  prominent = false,
  children,
}: {
  diameter: number;
  prominent?: boolean;
  children: ReactNode;
}) {
  const theme = useTheme();
  const forcedScheme = useForcedScheme();
  const opaque = useReduceTransparency();

  return (
    <GlassView
      glassEffectStyle={opaque ? "none" : "regular"}
      tintColor={opaque ? undefined : prominent ? theme.accent : theme.glassTint}
      isInteractive
      colorScheme={forcedScheme ?? "auto"}
      style={[
        surface.disc,
        { width: diameter, height: diameter },
        opaque && { backgroundColor: prominent ? theme.accent : theme.buttonFill },
      ]}
    >
      {children}
    </GlassView>
  );
}

const surface = StyleSheet.create({
  capsule: {
    minHeight: sizes.target,
    minWidth: sizes.target,
    justifyContent: "center",
  },
  pill: { borderRadius: radii.capsule, borderCurve: "circular" },
  expanded: { borderRadius: radii.composer, borderCurve: "continuous" },
  menu: { flex: 1, borderRadius: radii.composer, borderCurve: "continuous" },
  card: { borderRadius: radii.composer, borderCurve: "continuous" },
  morph: { position: "absolute", overflow: "hidden", borderCurve: "continuous" },
  disc: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.capsule,
    borderCurve: "circular",
  },
});
