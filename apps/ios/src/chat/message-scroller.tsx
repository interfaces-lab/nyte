import { createContext, use, useRef, useState } from "react";
import type { ComponentProps } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent, ViewInstance } from "react-native";
import { useIsFocused } from "expo-router";
import { useReducedMotion } from "react-native-reanimated";
import { KeyboardAwareLegendList, useKeyboardChatComposerInset } from "@legendapp/list/keyboard";
import type { LegendListRef } from "@legendapp/list/react-native";
import { INITIAL_DOCK_HEIGHT } from "../composer/composer-geometry.ts";
import { useScreenInsets } from "../ui/layout.tsx";
import { sizes } from "../ui/theme.ts";
import { INITIAL_SCROLL_AWAY, reduceScrollAway } from "./message-scroller-state.ts";
import type { ScrollAwayEvent } from "./message-scroller-state.ts";

interface ScrollerItem {
  messageId: string;
}

/**
 * The transcript's scroll state. The list's bottom inset is the dock's measured height plus the
 * keyboard, so the last row sits just above the composer. The list follows the end until the
 * person scrolls (including fast momentum flicks) more than a touch target above it.
 */
export function useMessageScroller() {
  const listRef = useRef<LegendListRef>(null);
  const dockRef = useRef<ViewInstance>(null);
  const scrollState = useRef(INITIAL_SCROLL_AWAY);
  const reduceMotion = useReducedMotion();
  const [away, setAway] = useState(false);

  const { contentInsetEndAdjustment, onComposerLayout } = useKeyboardChatComposerInset(
    listRef,
    dockRef,
    INITIAL_DOCK_HEIGHT,
  );

  const transition = (event: ScrollAwayEvent) => {
    const next = reduceScrollAway(scrollState.current, event);
    const prevAway = scrollState.current.away;
    scrollState.current = next;

    if (next.away !== prevAway) setAway(next.away);
  };

  return {
    listRef,
    dockRef,
    onDockLayout: onComposerLayout,
    contentInsetEndAdjustment,
    away,
    scrollToEnd: () => {
      const list = listRef.current;

      if (list === null) return;
      transition({ kind: "jump-start" });
      void list
        .scrollToEnd({ animated: !reduceMotion })
        .catch(() => undefined)
        .finally(() => {
          transition({ kind: "jump-settle" });
        });
    },
    onScrollBeginDrag: () => transition({ kind: "drag-begin" }),
    onScrollEndDrag: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const velocityY = nativeEvent.velocity?.y ?? 0;
      transition({ kind: "drag-end", hasMomentum: Math.abs(velocityY) > 0.05 });
    },
    onMomentumScrollBegin: () => transition({ kind: "momentum-begin" }),
    onMomentumScrollEnd: () => transition({ kind: "momentum-end" }),
    onScroll: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentSize, contentInset, contentOffset, layoutMeasurement } = nativeEvent;
      const fromEnd =
        contentSize.height + contentInset.bottom - contentOffset.y - layoutMeasurement.height;

      transition({ kind: "scroll", fromEnd, threshold: sizes.target });
    },
  };
}

export type MessageScrollerState = ReturnType<typeof useMessageScroller>;

export const MessageScrollerContext = createContext<MessageScrollerState | null>(null);

export function useScrollerContext(): MessageScrollerState {
  const scroller = use(MessageScrollerContext);

  if (scroller === null) throw new Error("A transcript part needs a MessageScrollerContext.");

  return scroller;
}

/**
 * The transcript list, anchored to the end. Freezes keyboard scroll reactions when the screen is
 * covered by a sheet, modal, or inactive tab so hidden transcripts never shift or reset to top.
 */
export function MessageScroller<T extends ScrollerItem>(
  props: { data: readonly T[] } & Pick<
    ComponentProps<typeof KeyboardAwareLegendList<T>>,
    | "renderItem"
    | "getItemType"
    | "extraData"
    | "contentContainerStyle"
    | "ListFooterComponent"
    | "ListFooterComponentStyle"
  >,
) {
  const focused = useIsFocused();
  const insets = useScreenInsets();
  const {
    listRef,
    contentInsetEndAdjustment,
    away,
    onScroll,
    onScrollBeginDrag,
    onScrollEndDrag,
    onMomentumScrollBegin,
    onMomentumScrollEnd,
  } = useScrollerContext();

  return (
    <KeyboardAwareLegendList
      {...props}
      ref={listRef}
      freeze={!focused}
      recycleItems={false}
      keyExtractor={(item) => item.messageId}
      style={{ flex: 1 }}
      estimatedItemSize={140}
      alignItemsAtEnd
      initialScrollAtEnd
      maintainScrollAtEnd={!away}
      keyboardLiftBehavior="always"
      keyboardOffset={insets.keyboardOffset}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="never"
      scrollIndicatorInsets={{ top: insets.top }}
      contentInsetEndAdjustment={contentInsetEndAdjustment}
      onScrollBeginDrag={onScrollBeginDrag}
      onScrollEndDrag={onScrollEndDrag}
      onMomentumScrollBegin={onMomentumScrollBegin}
      onMomentumScrollEnd={onMomentumScrollEnd}
      onScroll={onScroll}
    />
  );
}
