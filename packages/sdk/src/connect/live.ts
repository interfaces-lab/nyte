/**
 * A value that changes, read with `get` and watched with `subscribe`; `subscribe` answers the
 * function that stops watching.
 */
export interface Live<T> {
  readonly get: () => T;
  readonly subscribe: (listener: () => void) => () => void;
}

/** A {@linkcode Live} value its owner sets. */
export interface Cell<T> extends Live<T> {
  readonly set: (next: T) => void;
}

/** A {@linkcode Cell} holding `value`; setting the same value again tells no one. */
export function cell<T>(value: T): Cell<T> {
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      for (const listener of listeners) listener();
    },
  };
}
