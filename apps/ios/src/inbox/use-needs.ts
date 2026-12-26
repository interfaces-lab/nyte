import { useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useIsFocused } from "expo-router";
import type { Inbox } from "./inbox-data.ts";
import { chatNeed, needItems, needOrder, newlyNeeding, withNewChats } from "./needs.ts";
import type { Need, NeedItem, NeedOrder } from "./needs.ts";

export interface Needs {
  readonly items: readonly NeedItem[];
  readonly newlyNeeding: number;
  readonly sort: () => void;
  readonly unfold: (need: Need) => void;
}

const NOTHING_UNFOLDED: ReadonlySet<Need> = new Set();

export function useNeeds(inbox: Inbox): Needs {
  const focused = useIsFocused();
  const open = useSyncExternalStore(
    subscribeAppState,
    () => AppState.currentState !== "background",
  );
  const [held, setHeld] = useState<{ readonly key: string; readonly order: NeedOrder }>();
  const [unfolded, setUnfolded] = useState(NOTHING_UNFOLDED);
  const { content, marks, filter } = inbox;
  const chats =
    content.kind !== "rows"
      ? []
      : content.rows.flatMap((row) => {
          const need = chatNeed(row, marks(row));

          return need === undefined ? [] : [{ row, need }];
        });
  const key = JSON.stringify([filter.project, inbox.current, inbox.depth]);
  const looking = focused && open && chats.length > 0;
  const last = held !== undefined && looking && held.key === key ? held.order : undefined;
  const order = last === undefined ? needOrder(chats) : withNewChats(last, chats);

  if (looking) {
    if (order !== last) setHeld({ key, order });
  } else if (held !== undefined) {
    setHeld(undefined);
  }

  return {
    items: needItems(chats, order, unfolded),
    newlyNeeding: newlyNeeding(chats, order),
    sort: () => setHeld(undefined),
    unfold: (need) => setUnfolded((current) => new Set([...current, need])),
  };
}

function subscribeAppState(listener: () => void): () => void {
  const subscription = AppState.addEventListener("change", listener);

  return () => subscription.remove();
}
