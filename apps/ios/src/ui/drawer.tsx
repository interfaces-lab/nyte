import { createContext, use, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AppState, Keyboard, StyleSheet, useWindowDimensions, View } from "react-native";
import { Host } from "@expo/ui";
import { Rectangle } from "@expo/ui/swift-ui";
import { foregroundStyle } from "@expo/ui/swift-ui/modifiers";
import {
  GestureDetector,
  GestureHandlerRootView,
  GestureStateManager,
  usePanGesture,
} from "react-native-gesture-handler";
import type { GestureTouchEvent } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { FullWindowOverlay } from "react-native-screens";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { SidebarBackdropView } from "../../modules/nyte-native/src/sidebar-backdrop.ts";
import { useReduceTransparency } from "./glass.tsx";
import { useKeyCommand } from "./key-commands.ts";
import { useForcedScheme, useTheme } from "./theme.ts";
import { useMountEffect } from "./use-mount-effect.ts";

const AnimatedSidebarBackdrop = Animated.createAnimatedComponent(SidebarBackdropView);

export const SIDEBAR_EDGE_WIDTH = 28;

const HORIZONTAL_INTENT = 12;
const VERTICAL_TOLERANCE = 8;
const FLING_POINTS_PER_SECOND = 500;
const SETTLE = { duration: 300, dampingRatio: 0.8, overshootClamping: true } as const;

export interface DrawerControl {
  readonly open: boolean;
  readonly show: () => void;
  readonly hide: (instant?: boolean) => void;
  readonly navigate: (run: () => void) => void;
}

type DrawerView =
  | { readonly kind: "hidden" }
  | { readonly kind: "presented"; readonly open: boolean };

interface DrawerMotion {
  readonly begin: () => number | undefined;
  readonly update: (translation: number, owner: number) => void;
  readonly finish: (velocity: number, owner: number) => void;
  readonly cancel: (owner: number) => void;
}

const DrawerContext = createContext<DrawerControl | undefined>(undefined);
const MotionContext = createContext<DrawerMotion | undefined>(undefined);
const EdgeContext = createContext<ReturnType<typeof usePanGesture> | undefined>(undefined);
function singlePointer(event: GestureTouchEvent) {
  "worklet";
  if (event.numberOfTouches > 1) GestureStateManager.fail(event.handlerTag);
}

/** The authenticated sidebar's current visibility and navigation operations. */
export function useDrawer(): DrawerControl | undefined {
  return use(DrawerContext);
}

/** The nearest leading-edge recognizer, which row and photo gestures yield to. */
export function useDrawerEdgeGesture(): ReturnType<typeof usePanGesture> | undefined {
  return use(EdgeContext);
}

/** A scene's leading edge, including content presented outside the root native stack. */
export function DrawerEdge({
  children,
  enabled = true,
}: {
  children: ReactNode;
  enabled?: boolean;
}) {
  const motion = use(MotionContext);
  const drawer = useDrawer();
  const owner = useSharedValue(-1);
  const edge = usePanGesture({
    enabled: enabled && motion !== undefined,
    maxPointers: 1,
    hitSlop: { left: 0, width: SIDEBAR_EDGE_WIDTH },
    activeOffsetX: HORIZONTAL_INTENT,
    failOffsetX: -HORIZONTAL_INTENT,
    failOffsetY: [-VERTICAL_TOLERANCE, VERTICAL_TOLERANCE],
    shouldCancelWhenOutside: false,
    onTouchesDown: singlePointer,
    onActivate: (event) => {
      "worklet";
      const token = motion?.begin();
      owner.set(token ?? -1);
      if (token === undefined) GestureStateManager.fail(event.handlerTag);
    },
    onUpdate: (event) => {
      "worklet";
      motion?.update(event.translationX, owner.get());
    },
    onDeactivate: (event) => {
      "worklet";
      if (!event.canceled) motion?.finish(event.velocityX, owner.get());
    },
    onFinalize: (event) => {
      "worklet";
      if (event.canceled) motion?.cancel(owner.get());
    },
  });

  return (
    <EdgeContext value={edge}>
      <GestureDetector gesture={edge}>
        <View
          style={styles.fill}
          accessibilityActions={enabled ? [{ name: "magicTap", label: "Open sidebar" }] : undefined}
          onAccessibilityAction={(event) => {
            if (enabled && event.nativeEvent.actionName === "magicTap") drawer?.show();
          }}
        >
          {children}
        </View>
      </GestureDetector>
    </EdgeContext>
  );
}

/** One window-level sidebar above authenticated native stacks, with a stationary material. */
export function Drawer({
  panel,
  children,
  edgeEnabled,
}: {
  panel: ReactNode;
  children: ReactNode;
  edgeEnabled: boolean;
}) {
  const theme = useTheme();
  const scheme = useForcedScheme();
  const travel = useWindowDimensions().width;
  const reduced = useReducedMotion();
  const opaque = useReduceTransparency();
  const [view, setView] = useState<DrawerView>({ kind: "hidden" });
  const progress = useSharedValue(0);
  const target = useSharedValue(false);
  const tracking = useSharedValue(false);
  const start = useSharedValue(0);
  const origin = useSharedValue(false);
  const revision = useSharedValue(0);
  const commandOwner = useSharedValue(0);
  const commands = useRef(0);
  const backOwner = useSharedValue(-1);
  const alive = useRef(true);
  const presented = view.kind === "presented";
  const open = view.kind === "presented" && view.open;

  const report = (generation: number, command: number) => {
    if (!alive.current || command !== commands.current || revision.get() !== generation) {
      return;
    }
    const committed = target.get();
    if (committed || tracking.get() || progress.get() > 0) {
      setView({ kind: "presented", open: committed });
    }
  };
  const hideWindow = (generation: number, command: number) => {
    if (
      !alive.current ||
      command !== commands.current ||
      revision.get() !== generation ||
      tracking.get() ||
      target.get()
    ) {
      return;
    }
    setView({ kind: "hidden" });
  };
  const dismissKeyboard = () => Keyboard.dismiss();

  const transition = (shown: boolean, velocity: number, instant: boolean, command: number) => {
    "worklet";
    const generation = revision.get() + 1;
    revision.set(generation);
    commandOwner.set(command);
    target.set(shown);
    tracking.set(false);
    if (instant || reduced) {
      progress.set(shown ? 1 : 0);
      if (shown) scheduleOnRN(report, generation, command);
      else scheduleOnRN(hideWindow, generation, command);
      return;
    }
    scheduleOnRN(report, generation, command);
    progress.set(
      withSpring(shown ? 1 : 0, { ...SETTLE, velocity }, (finished) => {
        if (finished && !shown) scheduleOnRN(hideWindow, generation, command);
      }),
    );
  };
  const begin = () => {
    "worklet";
    if (tracking.get()) return undefined;
    const generation = revision.get() + 1;
    revision.set(generation);
    start.set(progress.get());
    origin.set(target.get());
    tracking.set(true);
    cancelAnimation(progress);
    scheduleOnRN(dismissKeyboard);
    scheduleOnRN(report, generation, commandOwner.get());
    return generation;
  };
  const update = (translation: number, owner: number) => {
    "worklet";
    if (!tracking.get() || revision.get() !== owner) return;
    progress.set(Math.min(1, Math.max(0, start.get() + translation / travel)));
  };
  const finish = (velocity: number, owner: number) => {
    "worklet";
    if (!tracking.get() || revision.get() !== owner) return;
    const shown =
      Math.abs(velocity) > FLING_POINTS_PER_SECOND ? velocity > 0 : progress.get() > 0.5;
    transition(shown, velocity / travel, false, commandOwner.get());
  };
  const cancel = (owner: number) => {
    "worklet";
    if (tracking.get() && revision.get() === owner) {
      transition(origin.get(), 0, false, commandOwner.get());
    }
  };
  const reset = () => {
    "worklet";
    transition(target.get(), 0, true, commandOwner.get());
  };
  const show = () => {
    Keyboard.dismiss();
    setView({ kind: "presented", open: true });
    commands.current += 1;
    scheduleOnUI(transition, true, 0, false, commands.current);
  };
  const hide = (instant = false) => {
    if (view.kind === "hidden" && !tracking.get()) return;
    Keyboard.dismiss();
    if (instant) setView({ kind: "hidden" });
    else {
      setView((current) =>
        current.kind === "hidden" ? current : { kind: "presented", open: false },
      );
    }
    commands.current += 1;
    scheduleOnUI(transition, false, 0, instant, commands.current);
  };
  const navigate = (run: () => void) => {
    hide(true);
    if (alive.current) run();
  };

  useMountEffect(() => {
    alive.current = true;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") scheduleOnUI(reset);
    });
    return () => {
      subscription.remove();
      alive.current = false;
      scheduleOnUI(reset);
    };
  });
  useKeyCommand("back", presented ? () => hide() : undefined);
  useKeyCommand("stop", presented ? () => hide() : undefined);

  const back = usePanGesture({
    enabled: presented,
    maxPointers: 1,
    activeOffsetX: [-HORIZONTAL_INTENT, HORIZONTAL_INTENT],
    failOffsetY: [-VERTICAL_TOLERANCE, VERTICAL_TOLERANCE],
    shouldCancelWhenOutside: false,
    onTouchesDown: singlePointer,
    onActivate: (event) => {
      "worklet";
      const token = begin();
      backOwner.set(token ?? -1);
      if (token === undefined) GestureStateManager.fail(event.handlerTag);
    },
    onUpdate: (event) => {
      "worklet";
      update(event.translationX, backOwner.get());
    },
    onDeactivate: (event) => {
      "worklet";
      if (!event.canceled) finish(event.velocityX, backOwner.get());
    },
    onFinalize: (event) => {
      "worklet";
      if (event.canceled) cancel(backOwner.get());
    },
  });
  const backdropProps = useAnimatedProps(() => ({ progress: progress.get() }));
  const backdrop = useAnimatedStyle(() => ({
    opacity: opaque ? (progress.get() > 0 ? 1 : 0) : progress.get(),
  }));
  const content = useAnimatedStyle(() => ({
    opacity: reduced ? progress.get() : 1,
    transform: [{ translateX: reduced ? 0 : (progress.get() - 1) * travel }],
  }));

  return (
    <DrawerContext value={{ open, show, hide, navigate }}>
      <MotionContext value={{ begin, update, finish, cancel }}>
        <View style={styles.fill}>
          <DrawerEdge enabled={edgeEnabled}>
            <View
              accessibilityElementsHidden={presented}
              importantForAccessibility={presented ? "no-hide-descendants" : "auto"}
              style={styles.fill}
            >
              {children}
            </View>
          </DrawerEdge>
          <FullWindowOverlay unstable_accessibilityContainerViewIsModal={presented}>
            <GestureHandlerRootView
              style={StyleSheet.absoluteFill}
              pointerEvents={presented ? "auto" : "none"}
            >
              <GestureDetector gesture={back}>
                <View style={StyleSheet.absoluteFill}>
                  {opaque ? null : (
                    <AnimatedSidebarBackdrop
                      progress={0}
                      appearance={scheme ?? "auto"}
                      animatedProps={backdropProps}
                      style={StyleSheet.absoluteFill}
                      pointerEvents="none"
                      accessibilityElementsHidden
                      importantForAccessibility="no-hide-descendants"
                    />
                  )}
                  <Animated.View
                    pointerEvents="none"
                    style={[StyleSheet.absoluteFill, backdrop]}
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                  >
                    {opaque ? (
                      <View
                        style={[StyleSheet.absoluteFill, { backgroundColor: theme.elevated }]}
                      />
                    ) : (
                      <Host
                        style={StyleSheet.absoluteFill}
                        colorScheme={scheme}
                        ignoreSafeArea="all"
                        pointerEvents="none"
                      >
                        <Rectangle
                          modifiers={[
                            foregroundStyle({
                              type: "linearGradient",
                              colors: [
                                theme.sidebarShadeLeading,
                                theme.sidebarShadeMiddle,
                                theme.sidebarShadeTrailing,
                              ],
                              startPoint: { x: 0, y: 0.5 },
                              endPoint: { x: 1, y: 0.5 },
                            }),
                          ]}
                        />
                      </Host>
                    )}
                  </Animated.View>
                  <Animated.View
                    accessibilityElementsHidden={!presented}
                    importantForAccessibility={presented ? "yes" : "no-hide-descendants"}
                    accessibilityViewIsModal={presented}
                    onAccessibilityEscape={() => hide()}
                    style={[StyleSheet.absoluteFill, content]}
                  >
                    {panel}
                  </Animated.View>
                </View>
              </GestureDetector>
            </GestureHandlerRootView>
          </FullWindowOverlay>
        </View>
      </MotionContext>
    </DrawerContext>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
