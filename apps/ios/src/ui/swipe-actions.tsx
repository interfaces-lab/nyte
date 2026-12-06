import { useRef } from "react";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { ColorValue } from "react-native";
import ReanimatedSwipeable, {
  SwipeDirection,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { useAnimatedReaction, useAnimatedStyle } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { html } from "react-strict-dom";
import { haptic } from "./haptics.ts";
import { iconSizes, space, textStyles, textTones, useTheme } from "./theme.ts";

/** One action a row reveals when swiped: a full-height button in a system colour. */
export interface SwipeAction {
  readonly label: string;
  readonly icon: SFSymbol;
  readonly tint: ColorValue;
  readonly run: () => void;
}

type Side = "leading" | "trailing";

const ACTION_WIDTH = 80;

const FULL_SWIPE_SHARE = 0.5;

const FALLBACK_ROW_WIDTH = 390;

let openRow: SwipeableMethods | null = null;

/**
 * A list row with an action under each edge. A short swipe opens the action to tap; a long one
 * runs it on release with a tap of haptics as it arms, and the row springs back. Long-pressing the
 * row still opens its menu, which VoiceOver reaches too.
 */
export function SwipeActions({
  leading,
  trailing,
  children,
}: {
  leading?: SwipeAction;
  trailing?: SwipeAction;
  children: ReactNode;
}) {
  const theme = useTheme();
  const row = useRef<SwipeableMethods>(null);
  const width = useRef(FALLBACK_ROW_WIDTH);
  const armed = useRef<Side | undefined>(undefined);

  const arm = (side: Side | undefined) => {
    if (armed.current === side) return;
    armed.current = side;

    if (side !== undefined) haptic("medium");
  };

  const fire = (side: Side) => {
    const action = side === "leading" ? leading : trailing;
    row.current?.close();
    action?.run();
  };

  const panel = (side: Side, action: SwipeAction | undefined) =>
    action === undefined
      ? undefined
      : (_progress: SharedValue<number>, translation: SharedValue<number>) => (
          <ActionPanel
            side={side}
            action={action}
            translation={translation}
            rowWidth={width.current}
            onArm={arm}
            onPress={() => fire(side)}
          />
        );

  return (
    <ReanimatedSwipeable
      ref={row}
      friction={1}
      overshootFriction={1}
      leftThreshold={ACTION_WIDTH / 2}
      rightThreshold={ACTION_WIDTH / 2}
      overshootLeft={leading !== undefined}
      overshootRight={trailing !== undefined}
      renderLeftActions={panel("leading", leading)}
      renderRightActions={panel("trailing", trailing)}
      childrenContainerStyle={{ backgroundColor: theme.paper }}
      onSwipeableWillOpen={(direction) => {
        if (openRow !== row.current) openRow?.close();
        openRow = row.current;
        const side = direction === SwipeDirection.RIGHT ? "leading" : "trailing";

        if (armed.current === side) fire(side);
      }}
      onSwipeableClose={() => {
        armed.current = undefined;

        if (openRow === row.current) openRow = null;
      }}
    >
      <Animated.View
        onLayout={(event) => {
          width.current = event.nativeEvent.layout.width;
        }}
      >
        {children}
      </Animated.View>
    </ReanimatedSwipeable>
  );
}

function ActionPanel({
  side,
  action,
  translation,
  rowWidth,
  onArm,
  onPress,
}: {
  side: Side;
  action: SwipeAction;
  translation: SharedValue<number>;
  rowWidth: number;
  onArm: (side: Side | undefined) => void;
  onPress: () => void;
}) {
  const theme = useTheme();
  const direction = side === "leading" ? 1 : -1;
  const fullSwipe = rowWidth * FULL_SWIPE_SHARE;

  useAnimatedReaction(
    () => translation.get() * direction > fullSwipe,
    (past, before) => {
      if (past !== before) scheduleOnRN(onArm, past ? side : undefined);
    },
  );

  const follow = useAnimatedStyle(() => {
    const revealed = Math.max(translation.get() * direction, ACTION_WIDTH);

    return { transform: [{ translateX: (revealed - ACTION_WIDTH) * direction }] };
  });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.label}
      onPress={onPress}
      style={panel.button}
    >
      <View
        style={[
          panel.fill,
          side === "leading" ? panel.fillLeading : panel.fillTrailing,
          { width: rowWidth, backgroundColor: action.tint },
        ]}
      />
      <Animated.View style={[panel.content, follow]}>
        <SymbolView name={action.icon} size={iconSizes.button} tintColor={theme.inkOnSolid} />
        <html.span style={[textStyles.meta, textTones.inkOnSolid]}>{action.label}</html.span>
      </Animated.View>
    </Pressable>
  );
}

const panel = StyleSheet.create({
  button: { width: ACTION_WIDTH, height: "100%", justifyContent: "center", overflow: "visible" },
  fill: { position: "absolute", top: 0, bottom: 0 },
  fillLeading: { left: 0 },
  fillTrailing: { right: 0 },
  content: { width: ACTION_WIDTH, alignItems: "center", gap: space.tight },
});
