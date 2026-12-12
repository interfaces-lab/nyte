import { useSyncExternalStore } from "react";

const TICK_MS = 1000;

const listeners = new Set<() => void>();

let now = Date.now();

let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  if (timer === undefined) {
    now = Date.now();
    timer = setInterval(tick, TICK_MS);
  }

  return () => {
    listeners.delete(listener);

    if (listeners.size > 0) return;
    clearInterval(timer);
    timer = undefined;
  };
}

function tick(): void {
  now = Date.now();

  for (const listener of listeners) listener();
}

function ignore(): () => void {
  return () => undefined;
}

/** The time, ticking every second while `ticking` holds. One timer serves every caller. */
export function useSecondClock(ticking: boolean): number {
  return useClockValue(ticking, (time) => time);
}

/** Subscribe to a displayed value so unchanged seconds do not render the whole screen. */
export function useClockValue<T extends string | number>(
  ticking: boolean,
  read: (time: number) => T,
): T {
  return useSyncExternalStore(ticking ? subscribe : ignore, () => read(now));
}
