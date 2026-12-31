import { useRef } from "react";
import { StyleSheet } from "react-native";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import Animated, { interpolate, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import { haptic } from "../ui/haptics.ts";
import { Inset } from "../ui/layout.tsx";
import {
  commandPanel,
  iconSizes,
  radii,
  sizes,
  space,
  textStyles,
  textTones,
  tokens,
  useTheme,
} from "../ui/theme.ts";
import type { HomeBarScroll } from "./home-bar-scroll.ts";

/** Only the home list drives the command palette and the floating tools. */
export interface HomeListControls {
  readonly search: () => void;
  readonly bar: HomeBarScroll;
}

const PULL_THRESHOLD = 88;

const FIELD_BLOCK = sizes.target + space.tight;

const PULLING_OPACITY = 0.7;

/** Feeds scrolling and pull-to-search from the same gesture without changing the list insets. */
export function usePullSearch(home: HomeListControls | undefined) {
  const pull = useSharedValue(0);
  const pulled = useRef(0);
  const armed = useRef(false);

  if (home === undefined) return undefined;
  const { bar } = home;
  const begin = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    bar.begin(nativeEvent.contentOffset.y);
  };

  return {
    pull,
    scroll: {
      alwaysBounceVertical: true,
      scrollEventThrottle: 16,
      onScrollBeginDrag: begin,
      onMomentumScrollBegin: begin,
      onMomentumScrollEnd: bar.end,
      onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
        bar.scroll(contentOffset.y, contentSize.height - layoutMeasurement.height);
        const distance = Math.max(0, -contentOffset.y);
        const past = distance >= PULL_THRESHOLD;

        if (distance !== pulled.current) {
          pulled.current = distance;
          pull.set(distance);
        }

        if (past === armed.current) return;
        armed.current = past;

        if (past) haptic("light");
      },
      onScrollEndDrag: () => {
        bar.end();
        if (armed.current) home.search();
      },
    },
  };
}

/** Reveals the search prompt as the person pulls past the top. */
export function PullSearchField({ pull, top }: { pull: SharedValue<number>; top: number }) {
  const theme = useTheme();
  const reveal = useAnimatedStyle(() => {
    const distance = pull.get();

    return {
      opacity:
        distance >= PULL_THRESHOLD
          ? 1
          : interpolate(distance, [FIELD_BLOCK / 2, PULL_THRESHOLD], [0, PULLING_OPACITY], "clamp"),
      transform: [{ translateY: distance }],
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[frame.field, { top: top - FIELD_BLOCK }, reveal]}
    >
      <Inset>
        <html.div style={styles.field}>
          <html.div style={styles.slot}>
            <SymbolView
              name="magnifyingglass"
              size={iconSizes.status}
              tintColor={theme.secondaryLabel}
              weight="semibold"
            />
          </html.div>
          <html.span style={[textStyles.body, textTones.tertiaryLabel, styles.placeholder]}>
            Search chats and commands
          </html.span>
        </html.div>
      </Inset>
    </Animated.View>
  );
}

const frame = StyleSheet.create({
  field: { position: "absolute", left: 0, right: 0 },
});

const styles = css.create({
  field: {
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    height: sizes.target,
    paddingInline: space.control,
    borderRadius: radii.capsule,
    borderCurve: "continuous",
    backgroundColor: tokens.groupedCard,
  },
  slot: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: commandPanel.slot,
  },
  placeholder: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
});
