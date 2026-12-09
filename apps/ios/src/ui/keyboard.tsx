import { createContext, use } from "react";
import type { ReactNode } from "react";
import { Dimensions, Keyboard } from "react-native";
import type { KeyboardEvent, StyleProp, ViewProps, ViewStyle } from "react-native";
import { KeyboardController, useKeyboardHandler } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { dockTranslateY, keyboardOverlapFromFrame } from "./keyboard-math.ts";
import { useMountEffect } from "./use-mount-effect.ts";

const KeyboardHeightContext = createContext<SharedValue<number> | null>(null);

function initialKeyboardHeight(): number {
  try {
    return KeyboardController.isVisible() ? Math.max(0, KeyboardController.state().height) : 0;
  } catch {
    return 0;
  }
}

/**
 * Single root source of truth for the software keyboard's bottom-docked height on the UI thread.
 *
 * `react-native-keyboard-controller`'s built-in `KeyboardProvider` skips `onKeyboardMoveEnd` on
 * iOS, does not listen to `keyboardWillChangeFrame` / `keyboardDidShow`, and can drop iOS 26 KVO
 * updates after a cancelled interactive dismiss or a QuickType/Emoji height change. We drive
 * smooth 120fps show/hide and 1:1 interactive drag via `useKeyboardHandler` (`onStart`,
 * `onInteractive`, `onEnd`), and reconcile with UIKit's `Keyboard` frame notifications so the
 * shared value can never drift out of sync and strand an input under the keyboard.
 */
export function KeyboardMetricsProvider({ children }: { children: ReactNode }) {
  const keyboardHeight = useSharedValue(initialKeyboardHeight());

  useKeyboardHandler(
    {
      onStart: (event) => {
        "worklet";
        keyboardHeight.set(Math.max(0, event.height));
      },
      onInteractive: (event) => {
        "worklet";
        keyboardHeight.set(Math.max(0, event.height));
      },
      onEnd: (event) => {
        "worklet";
        keyboardHeight.set(Math.max(0, event.height));
      },
    },
    [keyboardHeight],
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
    const onWillChange = Keyboard.addListener("keyboardWillChangeFrame", (event) => {
      const overlap = overlapFor(event);
      if (overlap > 0 && keyboardHeight.get() > 0) {
        keyboardHeight.set(overlap);
      }
    });
    const onDidChange = Keyboard.addListener("keyboardDidChangeFrame", (event) => {
      keyboardHeight.set(overlapFor(event));
    });

    return () => {
      onShow.remove();
      onHide.remove();
      onWillChange.remove();
      onDidChange.remove();
    };
  });

  return <KeyboardHeightContext value={keyboardHeight}>{children}</KeyboardHeightContext>;
}

/** The current bottom-docked keyboard height (`>= 0`) as a UI-thread shared value. */
export function useKeyboardHeight(): SharedValue<number> {
  const fromContext = use(KeyboardHeightContext);
  const fallback = useSharedValue(0);

  return fromContext ?? fallback;
}

/**
 * Anchors a bottom dock above the software keyboard without ever pushing it downward below its
 * resting position. Transparent regions default to `pointerEvents="box-none"` so scrollable content
 * behind the dock keeps receiving touches.
 */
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
