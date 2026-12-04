import { createContext, use, useRef, useState } from "react";
import type { ComponentProps } from "react";
import type { ViewInstance } from "react-native";
import {
  KeyboardAwareLegendList,
  useKeyboardChatComposerInset,
  useKeyboardScrollToEnd,
} from "@legendapp/list/keyboard";
import type { LegendListRef } from "@legendapp/list/react-native";
import { space } from "../ui/theme.ts";
import type { SendOutcome } from "./use-send.ts";

interface ScrollerItem {
  messageId: string;
  scrollAnchor: boolean;
}

/**
 * The transcript's scroll state: it follows new rows while the person is at the end, keeps the
 * end above the composer as the keyboard moves, and brings a sent message to the top.
 */
export function useMessageScroller() {
  const listRef = useRef<LegendListRef>(null);
  const composerRef = useRef<ViewInstance>(null);
  const anchorScrollPending = useRef(false);
  const [following, setFollowing] = useState(true);
  const [end, setEnd] = useState(false);
  const [anchorId, setAnchorId] = useState<string>();

  const { contentInsetEndAdjustment, onComposerLayout } = useKeyboardChatComposerInset(
    listRef,
    composerRef,
  );

  const { freeze, scrollMessageToEnd } = useKeyboardScrollToEnd({ listRef });

  return {
    listRef,
    composerRef,
    onComposerLayout,
    contentInsetEndAdjustment,
    freeze,
    anchorId,
    maintainScrollAtEnd: following ? { on: { dataChange: true, itemLayout: true } } : false,
    endHidden: end,
    scrollToEnd: () => {
      setFollowing(true);
      void scrollMessageToEnd({ animated: false, closeKeyboard: false });
    },
    anchorSend: async (sending: Promise<SendOutcome>) => {
      const outcome = await sending;

      if (outcome.kind !== "taken") return outcome;
      setFollowing(true);
      void outcome.answer.then((answer) => {
        if (answer.kind !== "sent") return;
        anchorScrollPending.current = true;
        setAnchorId(`submission:${answer.message}`);
        setFollowing(true);
      });

      return outcome;
    },
    onAnchorReady: () => {
      if (!anchorScrollPending.current) return;
      anchorScrollPending.current = false;
      void scrollMessageToEnd({ animated: false, closeKeyboard: false });
    },
    onScrollBeginDrag: () => setFollowing(false),
    onEndVisible: (visible: boolean) => {
      setEnd(!visible);

      if (visible) setFollowing(true);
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
  const {
    listRef,
    anchorId,
    onAnchorReady,
    contentInsetEndAdjustment,
    freeze,
    maintainScrollAtEnd,
    onScrollBeginDrag,
    onEndVisible,
  } = useScrollerContext();

  const anchorIndex =
    anchorId === undefined
      ? undefined
      : props.data.findIndex((item) => item.messageId === anchorId);

  return (
    <KeyboardAwareLegendList
      {...props}
      ref={listRef}
      recycleItems={false}
      keyExtractor={(item) => item.messageId}
      anchoredEndSpace={
        anchorIndex === undefined
          ? undefined
          : {
              anchorIndex: anchorIndex === -1 ? props.data.length : anchorIndex,
              anchorOffset: space.gutter,
              onReady: onAnchorReady,
            }
      }
      style={{ flex: 1 }}
      estimatedItemSize={140}
      initialScrollAtEnd
      keyboardLiftBehavior="whenAtEnd"
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      contentInsetEndAdjustment={contentInsetEndAdjustment}
      freeze={freeze}
      maintainScrollAtEnd={maintainScrollAtEnd}
      onScrollBeginDrag={onScrollBeginDrag}
      onEndVisible={onEndVisible}
    />
  );
}
