import { createContext, use, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps } from "react";
import { useWindowDimensions } from "react-native";
import type { NativeScrollEvent, NativeSyntheticEvent, ViewInstance } from "react-native";
import { useIsFocused } from "expo-router";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useReducedMotion } from "react-native-reanimated";
import { KeyboardAwareLegendList, useKeyboardChatComposerInset } from "@legendapp/list/keyboard";
import type { LegendListRef } from "@legendapp/list/react-native";
import type { IdEntry } from "@nyte-ai/sdk/server";
import { INITIAL_DOCK_HEIGHT } from "../composer/composer-geometry.ts";
import { useHost } from "../computers/host-context.tsx";
import { useTranscriptFont } from "../settings/preferences.ts";
import { useSaveWhenQuiet } from "../store/quiet.ts";
import { useReadingColumn, useScreenInsets } from "../ui/layout.tsx";
import { sizes, space } from "../ui/theme.ts";
import { createMessageHeights, heightScope, matchingHeights } from "./message-heights.ts";
import type { MeasuredItem } from "./message-heights.ts";
import {
  createOffscreenWorkTracker,
  findActiveWorkRow,
  INITIAL_SCROLL_AWAY,
  reduceScrollAway,
} from "./message-scroller-state.ts";
import type { ScrollAwayEvent } from "./message-scroller-state.ts";

/** Tracks the chat viewport, composer inset and work that has scrolled out of sight. */
export function useMessageScroller() {
  const listRef = useRef<LegendListRef>(null);
  const dockRef = useRef<ViewInstance>(null);
  const scrollState = useRef(INITIAL_SCROLL_AWAY);
  const reduceMotion = useReducedMotion();
  const [away, setAway] = useState(false);
  const [dockWork] = useState(createOffscreenWorkTracker);

  const { bottom } = useScreenInsets();
  const { contentInsetEndAdjustment, onComposerLayout } = useKeyboardChatComposerInset(
    listRef,
    dockRef,
    INITIAL_DOCK_HEIGHT + bottom,
  );

  const trackScroll = (event: ScrollAwayEvent) => {
    const next = reduceScrollAway(scrollState.current, event);
    const prevAway = scrollState.current.away;
    scrollState.current = next;

    if (next.away !== prevAway) setAway(next.away);
  };

  return {
    listRef,
    dockWork,
    dockRef,
    onDockLayout: onComposerLayout,
    contentInsetEndAdjustment,
    away,
    scrollToEnd: () => {
      const list = listRef.current;

      if (list === null) return;
      trackScroll({ kind: "jump-start" });
      void list
        .scrollToEnd({ animated: !reduceMotion })
        .catch(() => undefined)
        .finally(() => {
          trackScroll({ kind: "jump-settle" });
        });
    },
    onScrollBeginDrag: () => trackScroll({ kind: "drag-begin" }),
    onScrollEndDrag: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const velocityY = nativeEvent.velocity?.y ?? 0;
      trackScroll({ kind: "drag-end", hasMomentum: Math.abs(velocityY) > 0.05 });
    },
    onMomentumScrollBegin: () => trackScroll({ kind: "momentum-begin" }),
    onMomentumScrollEnd: () => trackScroll({ kind: "momentum-end" }),
    onScroll: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentSize, contentInset, contentOffset, layoutMeasurement } = nativeEvent;
      const fromEnd =
        contentSize.height + contentInset.bottom - contentOffset.y - layoutMeasurement.height;

      trackScroll({ kind: "scroll", fromEnd, threshold: sizes.target });
    },
  };
}

/** Controls shared by the chat and its dock. */
export type MessageScrollerState = ReturnType<typeof useMessageScroller>;

/** Connects the dock to the list in this chat. */
export const MessageScrollerContext = createContext<MessageScrollerState | null>(null);

/** Returns the nearest chat's scroller. */
export function useScrollerContext(): MessageScrollerState {
  const scroller = use(MessageScrollerContext);

  if (scroller === null) throw new Error("A transcript part needs a MessageScrollerContext.");

  return scroller;
}

const WORK_VISIBILITY = { itemVisiblePercentThreshold: 1 };

/** Measures transcript rows and tracks the active work line while reading earlier messages. */
export function MessageScroller<T extends MeasuredItem>({
  chat,
  workingTurn,
  onAtEndChange,
  ...props
}: {
  chat: string;
  workingTurn: IdEntry | undefined;
  onAtEndChange: (atEnd: boolean) => void;
  data: readonly T[];
} & Pick<
  ComponentProps<typeof KeyboardAwareLegendList<T>>,
  | "renderItem"
  | "getItemType"
  | "extraData"
  | "contentContainerStyle"
  | "ListFooterComponent"
  | "ListFooterComponentStyle"
  | "onStartReached"
>) {
  const focused = useIsFocused();
  const typing = useKeyboardState((keyboard) => keyboard.isVisible);
  const insets = useScreenInsets();
  const {
    listRef,
    dockWork,
    contentInsetEndAdjustment,
    away,
    onScroll,
    onScrollBeginDrag,
    onScrollEndDrag,
    onMomentumScrollBegin,
    onMomentumScrollEnd,
  } = useScrollerContext();

  const storage = useHost().store.records;
  const { width } = useReadingColumn();
  const { fontScale } = useWindowDimensions();
  const font = useTranscriptFont().value;
  const scope = heightScope(chat, width - 2 * space.turn, fontScale, font);
  const [measurements] = useState(createMessageHeights);
  const restored = useRef<string | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const { data } = props;
  const activeWork = focused && ready && away ? findActiveWorkRow(data, workingTurn) : undefined;

  useSaveWhenQuiet(() => measurements.save(storage, scope));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the live label can change without a row entering or leaving the viewport
  useLayoutEffect(() => dockWork.track(activeWork), [dockWork, activeWork]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- seeds virtualized positions before paint and invalidates old geometry after resizing
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || data.length === 0 || restored.current === scope) return;
    if (restored.current !== undefined) list.clearCaches({ mode: "sizes" });
    restored.current = scope;
    const state = list.getState();
    for (const { key, height } of matchingHeights(storage, scope, data)) {
      if (state.sizes.has(key) || state.indexByKey(key) === undefined) continue;
      list.setItemSize(key, { width, height });
    }
  }, [listRef, data, scope, storage, width]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- report the physical end only after LegendList has finished initial placement
  useEffect(() => {
    if (!ready || !focused) return;
    const state = listRef.current?.getState();
    if (!state) return;
    onAtEndChange(state.isAtEnd);
    const stop = state.listen("isAtEnd", onAtEndChange);
    return () => {
      stop();
      onAtEndChange(false);
    };
  }, [ready, focused, listRef, onAtEndChange]);

  return (
    <KeyboardAwareLegendList
      {...props}
      ref={listRef}
      freeze={!focused}
      recycleItems={false}
      keyExtractor={(item: T) => item.messageId}
      style={{ flex: 1 }}
      estimatedItemSize={140}
      onReady={() => setReady(true)}
      viewabilityConfig={activeWork === undefined ? undefined : WORK_VISIBILITY}
      onViewableItemsChanged={activeWork === undefined ? undefined : dockWork.setVisibleItems}
      onItemSizeChanged={({ itemData, size }: { itemData: T; size: number }) =>
        measurements.remember(scope, itemData, size)
      }
      alwaysBounceVertical={typing}
      maintainVisibleContentPosition
      alignItemsAtEnd
      initialScrollAtEnd
      maintainScrollAtEnd={!away}
      keyboardLiftBehavior="whenAtEnd"
      keyboardOffset={insets.bottom}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="never"
      scrollIndicatorInsets={{
        top: insets.top,
        bottom: insets.bottom + INITIAL_DOCK_HEIGHT,
      }}
      contentInsetEndAdjustment={contentInsetEndAdjustment}
      onScrollBeginDrag={onScrollBeginDrag}
      onScrollEndDrag={onScrollEndDrag}
      onMomentumScrollBegin={onMomentumScrollBegin}
      onMomentumScrollEnd={onMomentumScrollEnd}
      onScroll={onScroll}
    />
  );
}
