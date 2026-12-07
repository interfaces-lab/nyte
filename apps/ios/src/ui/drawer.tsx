import { createContext, use, useState } from "react";
import type { ReactNode } from "react";
import { Keyboard, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { Host } from "@expo/ui";
import { ZStack } from "@expo/ui/swift-ui";
import { background, frame } from "@expo/ui/swift-ui/modifiers";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useReduceTransparency } from "./glass.tsx";
import { PaneWidth } from "./layout.tsx";
import { sizes, useForcedScheme, useTheme } from "./theme.ts";

const PANEL_WIDTH = 336;

const EXPOSED_PAGE = 64;

const PAGE_RADIUS = 28;

const EDGE_SWIPE_WIDTH = 20;

const SLOP = 10;

const FLING_POINTS_PER_SECOND = 500;

const DRAG_RELEASE = { duration: 300, dampingRatio: 0.8, overshootClamping: true } as const;

const BUTTON_PRESS = { duration: 300, dampingRatio: 1, overshootClamping: true } as const;

export interface DrawerControl {
  readonly open: boolean;
  readonly show: () => void;
  readonly hide: (instant?: boolean) => void;
}

const DrawerContext = createContext<DrawerControl | undefined>(undefined);

export function useDrawer(): DrawerControl | undefined {
  return use(DrawerContext);
}

/**
 * The sidebar and the page beside it share one interruptible translation. Its exposed page is
 * covered by a native material and dismisses on tap or swipe. Only Home permits the edge-opening
 * gesture, leaving a chat's native back swipe alone.
 */
export function Drawer({
  panel,
  edgeSwipe,
  children,
}: {
  panel: ReactNode;
  edgeSwipe: boolean;
  children: ReactNode;
}) {
  const theme = useTheme();
  const scheme = useForcedScheme();
  const available = use(PaneWidth) ?? useWindowDimensions().width;
  const travel = Math.min(PANEL_WIDTH, Math.max(sizes.target, available - EXPOSED_PAGE));
  const reduced = useReducedMotion();
  const opaque = useReduceTransparency();
  const [open, setOpen] = useState(false);
  const progress = useSharedValue(0);
  const start = useSharedValue(0);

  const dismissKeyboard = () => Keyboard.dismiss();

  const settle = (shown: boolean, velocity: number) => {
    "worklet";

    const target = shown ? 1 : 0;

    progress.set(reduced ? target : withSpring(target, { ...DRAG_RELEASE, velocity }));
    scheduleOnRN(setOpen, shown);
  };

  const activate = () => {
    "worklet";

    start.set(progress.get());
    scheduleOnRN(dismissKeyboard);
  };

  const update = (event: { translationX: number }) => {
    "worklet";

    progress.set(Math.min(1, Math.max(0, start.get() + event.translationX / travel)));
  };

  const release = (event: { velocityX: number }) => {
    "worklet";

    const shown =
      Math.abs(event.velocityX) > FLING_POINTS_PER_SECOND
        ? event.velocityX > 0
        : progress.get() > 1 / 2;

    settle(shown, event.velocityX / travel);
  };

  const edge = usePanGesture({
    onActivate: activate,
    onUpdate: update,
    onDeactivate: release,
    enabled: edgeSwipe && !open,
    hitSlop: { left: 0, width: EDGE_SWIPE_WIDTH },
    activeOffsetX: SLOP,
    failOffsetY: [-SLOP, SLOP],
  });

  const back = usePanGesture({
    onActivate: activate,
    onUpdate: update,
    onDeactivate: release,
    enabled: open,
    activeOffsetX: -SLOP,
    failOffsetY: [-SLOP, SLOP],
  });

  const control: DrawerControl = {
    open,
    show: () => {
      Keyboard.dismiss();
      setOpen(true);
      progress.set(reduced ? 1 : withSpring(1, BUTTON_PRESS));
    },
    hide: (instant = false) => {
      Keyboard.dismiss();
      setOpen(false);
      progress.set(reduced || instant ? 0 : withSpring(0, BUTTON_PRESS));
    },
  };

  const page = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.get() * travel }],
    borderTopStartRadius: progress.get() * PAGE_RADIUS,
    borderBottomStartRadius: progress.get() * PAGE_RADIUS,
  }));

  const veil = useAnimatedStyle(() => ({ opacity: progress.get() }));

  const slid = useAnimatedStyle(() => ({
    transform: [{ translateX: (progress.get() - 1) * travel }],
  }));

  return (
    <DrawerContext value={control}>
      <GestureDetector gesture={back}>
        <View style={[styles.fill, styles.clip, { backgroundColor: theme.elevated }]}>
          <GestureDetector gesture={edge}>
            <Animated.View style={[styles.fill, styles.clip, page]}>
              <View
                accessibilityElementsHidden={open}
                importantForAccessibility={open ? "no-hide-descendants" : "auto"}
                pointerEvents={open ? "none" : "auto"}
                style={styles.fill}
              >
                {children}
              </View>
              <Animated.View
                pointerEvents={open ? "auto" : "none"}
                accessibilityElementsHidden={!open}
                importantForAccessibility={open ? "yes" : "no-hide-descendants"}
                style={[StyleSheet.absoluteFill, veil]}
              >
                <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                  {opaque ? (
                    <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.paper }]} />
                  ) : (
                    <Host style={StyleSheet.absoluteFill} colorScheme={scheme} ignoreSafeArea="all">
                      <ZStack
                        modifiers={[
                          frame({ maxWidth: Infinity, maxHeight: Infinity }),
                          background({ type: "material", material: "ultraThin" }),
                        ]}
                      >
                        {null}
                      </ZStack>
                    </Host>
                  )}
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close sidebar"
                  onPress={() => control.hide()}
                  style={StyleSheet.absoluteFill}
                />
              </Animated.View>
            </Animated.View>
          </GestureDetector>
          <Animated.View
            pointerEvents={open ? "auto" : "none"}
            accessibilityElementsHidden={!open}
            importantForAccessibility={open ? "yes" : "no-hide-descendants"}
            accessibilityViewIsModal={open}
            onAccessibilityEscape={() => control.hide()}
            style={[
              StyleSheet.absoluteFill,
              { width: travel, backgroundColor: theme.elevated },
              slid,
            ]}
          >
            {panel}
          </Animated.View>
        </View>
      </GestureDetector>
    </DrawerContext>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  clip: { overflow: "hidden" },
});
