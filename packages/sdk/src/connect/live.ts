export interface Live<T> {
  readonly get: () => T;
  readonly subscribe: (listener: () => void) => () => void;
}

export interface Cell<T> extends Live<T> {
  readonly set: (next: T) => void;
}

export function cell<T>(initial: T): Cell<T> {
  let value = initial;
  const listeners = new Set<() => void>();

  return {
    get: () => value,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    set: (next) => {
      if (Object.is(next, value)) return;
      value = next;

      for (const listener of listeners) listener();
    },
  };
}

export function whileWatched<T>(
  initial: T,
  start: (set: (next: T) => void) => () => void,
): Live<T> {
  const value = cell(initial);
  let listening = 0;
  let stop: (() => void) | null = null;

  return {
    get: value.get,
    subscribe: (listener) => {
      const leave = value.subscribe(listener);
      listening += 1;

      if (listening === 1) stop = start(value.set);

      let left = false;

      return () => {
        if (left) return;
        left = true;
        leave();
        listening -= 1;

        if (listening === 0) {
          stop?.();
          stop = null;
        }
      };
    },
  };
}
