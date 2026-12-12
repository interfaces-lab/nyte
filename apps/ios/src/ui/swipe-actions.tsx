import { use, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions } from "react-native";
import type { ColorValue } from "react-native";
import ReanimatedSwipeable, {
  SwipeDirection,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { DrawerSwipeContext } from "./drawer.tsx";
import { haptic } from "./haptics.ts";
import { iconSizes, sizes, space, typeScale, useTheme } from "./theme.ts";

export interface SwipeAction {
  readonly label: string;
  readonly icon: SFSymbol;
  readonly tint: ColorValue;
  readonly ink?: ColorValue;
  readonly run: () => void;
}

type Side = "leading" | "trailing";

const ACTION_WIDTH = 80;

const FULL_SWIPE_SHARE = 0.5;

let openRow: SwipeableMethods | null = null;

interface SwipeActionsProps {
  leading?: SwipeAction;
  trailing?: SwipeAction;
  children: ReactNode;
}

/** Full-width drawer gestures leave the entire row stationary, including on a cancelled drag. */
export function SwipeActions(props: SwipeActionsProps) {
  return use(DrawerSwipeContext) ? props.children : <SwipeableRow {...props} />;
}

function SwipeableRow({ leading, trailing, children }: SwipeActionsProps) {
  const row = useRef<SwipeableMethods>(null);
  const width = useSharedValue(0);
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
      : (progress: SharedValue<number>, translation: SharedValue<number>) => (
          <ActionPanel
            side={side}
            action={action}
            progress={progress}
            translation={translation}
            rowWidth={width}
            onArm={arm}
            onPress={() => fire(side)}
          />
        );

  return (
    <ReanimatedSwipeable
      ref={row}
      friction={1}
      overshootFriction={1}
      overshootLeft={leading !== undefined}
      overshootRight={trailing !== undefined}
      renderLeftActions={panel("leading", leading)}
      renderRightActions={panel("trailing", trailing)}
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
      <Animated.View onLayout={(event) => width.set(event.nativeEvent.layout.width)}>
        {children}
      </Animated.View>
    </ReanimatedSwipeable>
  );
}

function ActionPanel({
  side,
  action,
  progress,
  translation,
  rowWidth,
  onArm,
  onPress,
}: {
  side: Side;
  action: SwipeAction;
  progress: SharedValue<number>;
  translation: SharedValue<number>;
  rowWidth: SharedValue<number>;
  onArm: (side: Side | undefined) => void;
  onPress: () => void;
}) {
  const theme = useTheme();
  const width = ACTION_WIDTH * Math.max(1, Math.min(2, useWindowDimensions().fontScale));
  const [revealed, setRevealed] = useState(false);
  const direction = side === "leading" ? 1 : -1;
  const ink = action.ink ?? theme.inkOnSolid;

  useAnimatedReaction(
    () => progress.get() > 0,
    (visible, previous) => {
      if (visible !== previous) scheduleOnRN(setRevealed, visible);
    },
  );

  useAnimatedReaction(
    () => rowWidth.get() > 0 && translation.get() * direction > rowWidth.get() * FULL_SWIPE_SHARE,
    (past, before) => {
      if (past !== before) scheduleOnRN(onArm, past ? side : undefined);
    },
  );

  const strip = useAnimatedStyle(() => ({
    width: Math.max(translation.get() * direction, 0),
    opacity: progress.get() > 0 ? 1 : 0,
  }));

  const follow = useAnimatedStyle(() => {
    const distance = Math.max(translation.get() * direction, 0);
    const offset = distance - width;

    return { transform: [{ translateX: (offset < 0 ? offset / 2 : offset) * direction }] };
  });

  return (
    <Pressable
      accessible={revealed}
      accessibilityRole="button"
      accessibilityLabel={action.label}
      accessibilityElementsHidden={!revealed}
      importantForAccessibility={revealed ? "yes" : "no-hide-descendants"}
      onPress={onPress}
      style={[panel.button, { width }]}
    >
      <Animated.View
        style={[
          panel.strip,
          side === "leading" ? panel.leading : panel.trailing,
          { backgroundColor: action.tint },
          strip,
        ]}
      >
        <Animated.View
          style={[
            panel.content,
            { width },
            side === "leading" ? panel.leading : panel.trailing,
            follow,
          ]}
        >
          <SymbolView name={action.icon} size={iconSizes.button} tintColor={ink} />
          <Text numberOfLines={1} adjustsFontSizeToFit style={[panel.label, { color: ink }]}>
            {action.label}
          </Text>
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

const panel = StyleSheet.create({
  button: { height: "100%", minHeight: sizes.target, overflow: "visible" },
  strip: { position: "absolute", top: 0, bottom: 0, overflow: "hidden" },
  leading: { left: 0 },
  trailing: { right: 0 },
  content: {
    position: "absolute",
    top: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: space.tight,
  },
  label: {
    ...typeScale.meta,
    paddingHorizontal: space.control,
    textAlign: "center",
  },
});
