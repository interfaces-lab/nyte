import { createContext, use, useRef, useState } from "react";
import type { ComponentProps } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent, ViewInstance } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAwareLegendList, useKeyboardChatComposerInset } from "@legendapp/list/keyboard";
import type { LegendListRef } from "@legendapp/list/react-native";
import { sizes } from "../ui/theme.ts";

interface ScrollerItem {
  messageId: string;
}

/**
 * The transcript's scroll state. The list's bottom inset is the dock's measured height plus the
 * keyboard, so the last row sits just above the composer. The list follows the end until the
 * person scrolls more than a touch target above it, measured to the end of that inset.
 */
export function useMessageScroller() {
  const listRef = useRef<LegendListRef>(null);
  const dockRef = useRef<ViewInstance>(null);
  const jumping = useRef(false);
  const dragging = useRef(false);
  const awayRef = useRef(false);
  const reduceMotion = useReducedMotion();
  const [away, setAway] = useState(false);

  const { contentInsetEndAdjustment, onComposerLayout } = useKeyboardChatComposerInset(
    listRef,
    dockRef,
  );

  const updateAway = (next: boolean) => {
    if (awayRef.current === next) return;
    awayRef.current = next;
    setAway(next);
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
      jumping.current = true;
      updateAway(false);
      void list
        .scrollToEnd({ animated: !reduceMotion })
        .catch(() => undefined)
        .finally(() => {
          jumping.current = false;
        });
    },
    onScrollBeginDrag: () => {
      dragging.current = true;
      jumping.current = false;
    },
    onScrollEndDrag: () => {
      dragging.current = false;
    },
    onScroll: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (jumping.current) return;
      const { contentSize, contentInset, contentOffset, layoutMeasurement } = nativeEvent;
      const fromEnd =
        contentSize.height + contentInset.bottom - contentOffset.y - layoutMeasurement.height;
      const nextAway = fromEnd > sizes.target;

      if (!awayRef.current && nextAway && !dragging.current) return;
      updateAway(nextAway);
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
 * The transcript list, anchored to the end. The dock keeps the home indicator's inset while the
 * keyboard is up, so the keyboard lifts the list by that much less.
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
  const homeIndicator = useSafeAreaInsets().bottom;
  const { listRef, contentInsetEndAdjustment, away, onScroll, onScrollBeginDrag, onScrollEndDrag } =
    useScrollerContext();

  return (
    <KeyboardAwareLegendList
      {...props}
      ref={listRef}
      recycleItems={false}
      keyExtractor={(item) => item.messageId}
      style={{ flex: 1 }}
      estimatedItemSize={140}
      alignItemsAtEnd
      initialScrollAtEnd
      maintainScrollAtEnd={!away}
      keyboardLiftBehavior="always"
      keyboardOffset={homeIndicator}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      contentInsetEndAdjustment={contentInsetEndAdjustment}
      onScrollBeginDrag={onScrollBeginDrag}
      onScrollEndDrag={onScrollEndDrag}
      onScroll={onScroll}
    />
  );
}
