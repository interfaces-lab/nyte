import { useSyncExternalStore } from "react";
import { listenerSet } from "../lib/listener-set.ts";
import type { CursorLocation } from "./status-bar.tsx";
import { enclosingSymbolIndex } from "../language/symbols.ts";

const cursors = new Map<string, CursorLocation>();

const listeners = listenerSet();

export function documentSlotKey(paneId: string, path: string): string {
  return `${paneId}\0${path}`;
}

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

export function useEnclosingSymbol(
  slot: string | undefined,
  symbols: readonly { readonly line: number; readonly endLine: number }[],
): number | undefined {
  return useSyncExternalStore(listeners.subscribe, () =>
    enclosingSymbolIndex(symbols, slot === undefined ? undefined : cursors.get(slot)?.line),
  );
}
