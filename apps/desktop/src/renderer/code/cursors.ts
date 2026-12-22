import { useSyncExternalStore } from "react";
import { listenerSet } from "../lib/listener-set.ts";
import type { CursorLocation } from "./status-bar.tsx";
import { enclosingSymbolIndex } from "../language/symbols.ts";

const cursors = new Map<string, CursorLocation>();

const listeners = listenerSet();

/** Names one pane's view of a file: where its handle and its caret are kept. */
export function documentSlotKey(paneId: string, path: string): string {
  return `${paneId}\0${path}`;
}

/**
 * Where the caret is in each pane's view of a file. It lives outside React's tree so that a caret move re-renders
 * only what shows it, the status bar, the breadcrumb and the outline, and not the window around them.
 */
export const cursorStore = {
  get: (slot: string): CursorLocation | undefined => cursors.get(slot),
  set(slot: string, cursor: CursorLocation | null): void {
    const before = cursors.get(slot);

    if (before?.line === cursor?.line && before?.column === cursor?.column) return;
    if (cursor === null) cursors.delete(slot);
    else cursors.set(slot, cursor);
    listeners.notify();
  },
};

export function useCursor(slot: string | undefined): CursorLocation | undefined {
  return useSyncExternalStore(listeners.subscribe, () =>
    slot === undefined ? undefined : cursors.get(slot),
  );
}

/**
 * The index of the symbol the slot's caret is in. A view of the symbols renders again only when the
 * caret enters another one, not on every keystroke.
 */
export function useEnclosingSymbol(
  slot: string | undefined,
  symbols: readonly { readonly line: number; readonly endLine: number }[],
): number | undefined {
  return useSyncExternalStore(listeners.subscribe, () =>
    enclosingSymbolIndex(symbols, slot === undefined ? undefined : cursors.get(slot)?.line),
  );
}
