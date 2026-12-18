import { useSyncExternalStore } from "react";

interface Clock {
  tick: number;
  timer: ReturnType<typeof setInterval> | undefined;
  readonly listeners: Set<() => void>;
  readonly subscribe: (listener: () => void) => () => void;
}

const clocks = new Map<number, Clock>();

function clockFor(period: number): Clock {
  const existing = clocks.get(period);

  if (existing !== undefined) return existing;

  const clock: Clock = {
    tick: 0,
    timer: undefined,
    listeners: new Set(),
    subscribe(listener) {
      clock.listeners.add(listener);
      clock.timer ??= setInterval(() => {
        clock.tick += 1;
        for (const notify of clock.listeners) notify();
      }, period);

      return () => {
        clock.listeners.delete(listener);
        if (clock.listeners.size > 0) return;
        clearInterval(clock.timer);
        clock.timer = undefined;
      };
    },
  };

  clocks.set(period, clock);

  return clock;
}

/**
 * Counts up once every `period` milliseconds. Every caller with the same period shares one timer,
 * so the things it moves stay in step.
 */
export function useTick(period: number): number {
  const clock = clockFor(period);

  return useSyncExternalStore(clock.subscribe, () => clock.tick);
}
