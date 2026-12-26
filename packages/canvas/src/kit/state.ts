import { useCallback, useSyncExternalStore } from "react";
import type { CanvasState, Json } from "../protocol/canvas-protocol.ts";

const values = new Map<string, Json>();

const listeners = new Set<() => void>();

let report: (() => void) | undefined;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

function publish(): void {
  for (const listener of listeners) listener();
}

export function canvasState(): CanvasState {
  return Object.fromEntries(values);
}

export function seedCanvasState(state: CanvasState): void {
  let added = false;

  for (const [key, value] of Object.entries(state)) {
    if (values.has(key)) continue;
    values.set(key, value);
    added = true;
  }

  if (added) publish();
}

export function followCanvasState(state: CanvasState): void {
  for (const [key, value] of Object.entries(state)) values.set(key, value);
  publish();
}

export function reportCanvasState(listener: () => void): void {
  report = listener;
}

function kept<T extends Json>(key: string, initial: T): T {
  const value = values.get(key);

  return value !== undefined && fits(value, initial) ? value : initial;
}

function jsonType(value: Json): string {
  if (value === null) return "null";

  return Array.isArray(value) ? "array" : typeof value;
}

function fits<T extends Json>(value: Json, initial: T): value is T {
  return jsonType(value) === jsonType(initial);
}

export function useCanvasState<T extends Json>(
  key: string,
  initial: T,
): [T, (next: T | ((prev: T) => T)) => void] {
  const shown = useSyncExternalStore(subscribe, () => kept(key, initial));
  const set = useCallback(
    (next: T | ((prev: T) => T)): void => {
      const resolved = typeof next === "function" ? next(kept(key, initial)) : next;

      if (values.get(key) === resolved) return;
      values.set(key, resolved);
      publish();
      report?.();
    },
    [key, initial],
  );

  return [shown, set];
}
