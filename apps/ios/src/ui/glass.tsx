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

function subscribeReduceTransparency(onChange: () => void): () => void {
  const update = (enabled: boolean) => {
    if (enabled === reduceTransparency) return;
    reduceTransparency = enabled;
    onChange();
  };

  const subscription = AccessibilityInfo.addEventListener("reduceTransparencyChanged", update);

  AccessibilityInfo.isReduceTransparencyEnabled().then(update, () => undefined);

  return () => subscription.remove();
}

/**
 * Whether Reduce Transparency is on, so glass is a solid fill. `GlassView` doesn't honour it by
 * itself; the attachment surface reads it to fade that fill, which has no glass to materialize.
 */
export function useReduceTransparency(): boolean {
  return useSyncExternalStore(subscribeReduceTransparency, () => reduceTransparency);
}

/**
 * The composer's glass: its capsule, and the `@` and `/` menu that floats above it. Anything else
 * that floats uses `GlassButton`; nothing else in the content layer is glass. The glass clips
 * itself, so neither it nor its parents may clip, or the rim and the press bulge are cut. A parent
 * may scale it but never fade it: UIKit drops the effect under a low alpha.
 *
 * The capsule is interactive and there from the start. The menu is a backdrop for its rows, so it
 * isn't, and it fills its frame and materializes after its first layout, the way UIKit brings glass
 * in. Its content mounts in the same commit, so an entering fade on it runs in step with the glass.
 * `morph` is the attachment surface that opens out of the capsule's +: an interactive shape whose
 * frame, corners and scale come from the animated `style`, and which materializes and dissolves
 * with `materialized`. It clips what it holds, because its content is scaled to a frame that keeps
 * changing. Under Reduce Transparency, which `GlassView` doesn't honour by itself, each is a solid
 * fill instead.
 */
export function GlassSurface(
  props:
    | { variant?: "capsule" | "compact" | "menu"; children: ReactNode }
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
  const opaque = useSyncExternalStore(subscribeReduceTransparency, () => reduceTransparency);
  const fill = opaque && { backgroundColor: theme.elevated, boxShadow: theme.elevatedShadow };

  if (props.variant === "morph") {
    return (
      <AnimatedGlassView
        glassEffectStyle={{
          style: props.materialized && !opaque ? "regular" : "none",
          animate: true,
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

  return (
    <StaticGlass variant={props.variant ?? "capsule"} fill={fill}>
      {props.children}
    </StaticGlass>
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

function StaticGlass({
  variant,
  fill,
  children,
}: {
  variant: "capsule" | "compact" | "menu";
  fill: false | ViewStyle;
  children: ReactNode;
}) {
  const forcedScheme = useForcedScheme();
  const opaque = fill !== false;
  const menu = variant === "menu";
  const [laidOut, setLaidOut] = useState(!menu);

  const glass: GlassViewProps["glassEffectStyle"] = menu
    ? { style: laidOut ? "regular" : "none", animate: true, animationDuration: MATERIALIZE_SECONDS }
    : variant === "compact"
      ? "clear"
      : "regular";

  if (menu) {
    return (
      <GlassView
        glassEffectStyle={opaque ? "none" : glass}
        isInteractive={false}
        colorScheme={forcedScheme ?? "auto"}
        onLayout={laidOut ? undefined : () => setLaidOut(true)}
        style={[surface.menu, fill]}
      >
        {laidOut ? children : null}
      </GlassView>
    );
  }

  // WARNING: keep GlassView as a non-interactive sibling backdrop so UIKit never reparents RCTUITextView when glassEffectStyle changes on focus.
  return (
    <View style={[surface.capsule, fill]}>
      <GlassView
        glassEffectStyle={opaque ? "none" : glass}
        isInteractive={false}
        colorScheme={forcedScheme ?? "auto"}
        pointerEvents="none"
        style={surface.capsuleBackdrop}
      />
      {children}
    </View>
  );
}

const surface = StyleSheet.create({
  capsule: {
    minHeight: sizes.target,
    minWidth: sizes.target,
    borderRadius: radii.group,
    borderCurve: "continuous",
    justifyContent: "center",
  },
  capsuleBackdrop: {
    ...StyleSheet.absoluteFill,
    borderRadius: radii.group,
    borderCurve: "continuous",
  },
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
