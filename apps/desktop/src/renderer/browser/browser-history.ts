import { useSyncExternalStore } from "react";
import type { BrowserEvent, BrowserHistoryEntry } from "../../shared/browser-contract.ts";
import { listenerSet } from "../lib/listener-set.ts";
import { browserBridge } from "./browser-bridge.ts";

const NONE: readonly BrowserHistoryEntry[] = [];

const histories = new Map<string | null, readonly BrowserHistoryEntry[]>();

const asked = new Set<string | null>();

const { subscribe, notify } = listenerSet();

function load(owner: string | null): void {
  if (asked.has(owner)) return;
  asked.add(owner);
  void browserBridge()
    ?.history({ owner })
    .then(
      (entries) => {
        if (histories.has(owner)) return;
        histories.set(owner, entries);
        notify();
      },
      () => asked.delete(owner),
    );
}

const watchers = new Map<string | null, (listener: () => void) => () => void>();

function watch(owner: string | null): (listener: () => void) => () => void {
  let watcher = watchers.get(owner);

  if (watcher === undefined) {
    watcher = (listener) => {
      load(owner);

      return subscribe(listener);
    };
    watchers.set(owner, watcher);
  }

  return watcher;
}

/** A folder's visit history, newest first, as main keeps it. */
export function useBrowserHistory(owner: string | null): readonly BrowserHistoryEntry[] {
  return useSyncExternalStore(watch(owner), () => histories.get(owner) ?? NONE);
}

export function applyBrowserHistory(
  event: Extract<BrowserEvent, { kind: "browser_history_changed" }>,
): void {
  histories.set(event.owner, event.entries);
  notify();
}
