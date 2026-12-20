import { useCallback, useSyncExternalStore } from "react";
import type { CanvasState, Json } from "../protocol/canvas-protocol.ts";

const values = new Map<string, Json>();

const listeners = new Set<() => void>();

let report: ((state: CanvasState) => void) | undefined;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

function publish(): void {
  for (const listener of listeners) listener();
}

/** Every value the canvas keeps, by key. */
export function canvasState(): CanvasState {
  return Object.fromEntries(values);
}

/**
 * Seeds the store from the state a version was saved with. A key the store holds already keeps
 * its value, so a module swapped into a running shell keeps what the owner set in it.
 */
export function seedCanvasState(state: CanvasState): void {
  let added = false;

  for (const [key, value] of Object.entries(state)) {
    if (values.has(key)) continue;
    values.set(key, value);
    added = true;
  }

  if (added) publish();
}

/** Sets what hears each change the canvas makes, with the whole store, for the host to save. */
export function reportCanvasState(listener: (state: CanvasState) => void): void {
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

/**
 * A value the owner sets in a canvas, such as a slider's position, a toggle or a selection, kept
 * by `key` outside React. It outlives a remount and a new version of the canvas loaded in its
 * place, and the host saves it with the version, so the next version starts from it. A key with no
 * saved value, or one saved with another JSON type than `initial`'s, starts at `initial`.
 */
export function useCanvasState<T extends Json>(
  key: string,
  initial: T,
): [T, (next: T | ((prev: T) => T)) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => values.get(key),
    () => values.get(key),
  );
  const shown = value !== undefined && fits(value, initial) ? value : initial;
  const set = useCallback(
    (next: T | ((prev: T) => T)): void => {
      const resolved = typeof next === "function" ? next(kept(key, initial)) : next;

      if (values.get(key) === resolved) return;
      values.set(key, resolved);
      publish();
      report?.(canvasState());
    },
    [key, initial],
  );

  return [shown, set];
}
