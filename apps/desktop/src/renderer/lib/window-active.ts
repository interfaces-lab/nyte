import { useSyncExternalStore } from "react";

let active = true;

const listeners = new Set<() => void>();

function watch(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

export function setWindowActive(next: boolean): void {
  if (next === active) return;
  active = next;
  for (const listener of listeners) listener();
}

export function useWindowActive(): boolean {
  return useSyncExternalStore(
    watch,
    () => active,
    () => true,
  );
}
