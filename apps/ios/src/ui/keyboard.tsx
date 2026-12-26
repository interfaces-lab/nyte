import { createContext, use, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { Dimensions, Keyboard } from "react-native";
import type { KeyboardEvent, StyleProp, ViewProps, ViewStyle } from "react-native";
import { KeyboardController, useKeyboardHandler } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { dockTranslateY, keyboardOverlapFromFrame } from "./keyboard-math.ts";
import { useMountEffect } from "./use-mount-effect.ts";

const IOS_KEYBOARD_SPRING = { stiffness: 1000, damping: 500, mass: 3 } as const;

const KeyboardHeightContext = createContext<SharedValue<number> | null>(null);

function initialKeyboardHeight(): number {
  try {
    return KeyboardController.isVisible() ? Math.max(0, KeyboardController.state().height) : 0;
  } catch {
    return 0;
  }
}

export function KeyboardMetricsProvider({ children }: { children: ReactNode }) {
  const keyboardHeight = useSharedValue(initialKeyboardHeight());
  const leading = useSharedValue(false);

  useKeyboardHandler(
    {
      onStart: (event) => {
        "worklet";
        const target = Math.max(0, event.height);
        const rises = event.duration > 0 && target > keyboardHeight.get();
        leading.set(rises);
        // WARNING: onMove samples the keyboard a frame late, so a rising dock runs the keyboard's own spring or the keyboard covers it.
        if (rises) keyboardHeight.set(withSpring(target, IOS_KEYBOARD_SPRING));
        else if (event.duration === 0) keyboardHeight.set(target);
      },
      onMove: (event) => {
        "worklet";
        if (leading.get() && event.height <= keyboardHeight.get()) return;
        leading.set(false);
        keyboardHeight.set(Math.max(0, event.height));
      },
      onInteractive: (event) => {
        "worklet";
        leading.set(false);
        keyboardHeight.set(Math.max(0, event.height));
      },
      onEnd: (event) => {
        "worklet";
        leading.set(false);
        keyboardHeight.set(Math.max(0, event.height));
      },
    },
    [keyboardHeight, leading],
  );

  useMountEffect(() => {
    const overlapFor = (event: KeyboardEvent): number =>
      keyboardOverlapFromFrame(Dimensions.get("screen").height, event.endCoordinates);

    const onShow = Keyboard.addListener("keyboardDidShow", (event) => {
      keyboardHeight.set(overlapFor(event));
    });
    const onHide = Keyboard.addListener("keyboardDidHide", () => {
      keyboardHeight.set(0);
    });
    const onDidChange = Keyboard.addListener("keyboardDidChangeFrame", (event) => {
      keyboardHeight.set(overlapFor(event));
    });

    return () => {
      onShow.remove();
      onHide.remove();
      onDidChange.remove();
    };
  });

  return <KeyboardHeightContext value={keyboardHeight}>{children}</KeyboardHeightContext>;
}

function subscribeSettled(listener: () => void): () => void {
  const subscriptions = [
    Keyboard.addListener("keyboardDidShow", listener),
    Keyboard.addListener("keyboardDidHide", listener),
  ];

  return () => {
    for (const subscription of subscriptions) subscription.remove();
  };
}

function settledHeight(): number {
  const frame = Keyboard.metrics();

  return frame ? keyboardOverlapFromFrame(Dimensions.get("screen").height, frame) : 0;
}

/** The keyboard's height at rest. It changes once per show or hide, so a layout can follow it. */
export function useSettledKeyboardHeight(): number {
  return useSyncExternalStore(subscribeSettled, settledHeight);
}

export function useKeyboardHeight(): SharedValue<number> {
  const fromContext = use(KeyboardHeightContext);
  const fallback = useSharedValue(0);

  return fromContext ?? fallback;
}

export function KeyboardDock({
  bottomInset,
  enabled = true,
  pointerEvents = "box-none",
  style,
  children,
}: {
  bottomInset: number;
  enabled?: boolean;
  pointerEvents?: ViewProps["pointerEvents"];
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const keyboardHeight = useKeyboardHeight();
  const lift = useAnimatedStyle(() => ({
    transform: [{ translateY: dockTranslateY(keyboardHeight.get(), bottomInset, enabled) }],
  }));

  return (
    <Animated.View pointerEvents={pointerEvents} style={[style, lift]}>
      {children}
    </Animated.View>
  );
}
