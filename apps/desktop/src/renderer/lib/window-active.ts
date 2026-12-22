import { useSyncExternalStore } from "react";

let active = true;

const listeners = new Set<() => void>();

function watch(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

/** Records whether this window is the active one, as the main process tells it. */
export function setWindowActive(next: boolean): void {
  if (next === active) return;
  active = next;
  for (const listener of listeners) listener();
}

/**
 * Whether this window is the active one, for how its chrome looks. It stays true while a browser
 * page inside the window has the keyboard, which `useWindowFocused` doesn't.
 */
export function useWindowActive(): boolean {
  return useSyncExternalStore(
    watch,
    () => active,
    () => true,
  );
}
