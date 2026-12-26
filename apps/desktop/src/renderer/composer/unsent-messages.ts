import type { IdChat, StoreItem } from "@nyte-ai/sdk/server";
import { useSyncExternalStore } from "react";
import { listenerSet } from "../lib/listener-set.ts";

const SHOWN_AFTER_MS = 1000;

const NONE: readonly StoreItem[] = [];

const listeners = listenerSet();

let unsent: ReadonlyMap<IdChat, readonly StoreItem[]> = new Map();

function change(chat: IdChat, next: (items: readonly StoreItem[]) => readonly StoreItem[]): void {
  unsent = new Map(unsent).set(chat, next(unsent.get(chat) ?? NONE));
  listeners.notify();
}

/** Shows a message in its chat as unsent while the server is slow to take it. */
export function showWhileUnsent(chat: IdChat, item: StoreItem, sent: Promise<unknown>): void {
  const timer = setTimeout(() => change(chat, (items) => [...items, item]), SHOWN_AFTER_MS);

  const settled = (): void => {
    clearTimeout(timer);

    if (unsent.get(chat)?.includes(item) === true) {
      change(chat, (items) => items.filter((held) => held !== item));
    }
  };
  sent.then(settled, settled);
}

export function useUnsentMessages(chat: IdChat): readonly StoreItem[] {
  return useSyncExternalStore(listeners.subscribe, () => unsent.get(chat) ?? NONE);
}
