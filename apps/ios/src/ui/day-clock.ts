import { useSyncExternalStore } from "react";
import { AppState } from "react-native";

const listeners = new Set<() => void>();

let stop: (() => void) | undefined;

export function startOfDay(at: number, daysAfter = 0): number {
  const date = new Date(at);

  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + daysAfter).getTime();
}

export function today(): number {
  return startOfDay(Date.now());
}

function watch(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const waitForMidnight = () => {
    clearTimeout(timer);
    timer = setTimeout(turn, startOfDay(Date.now(), 1) - Date.now());
  };

  function turn() {
    waitForMidnight();

    for (const listener of listeners) listener();
  }

  waitForMidnight();
  // WARNING: timers stand still while the app is suspended, so midnight can pass without one.
  const returning = AppState.addEventListener("change", (state) => {
    if (state === "active") turn();
  });

  return () => {
    clearTimeout(timer);
    returning.remove();
  };
}

export function onDayChange(listener: () => void): () => void {
  listeners.add(listener);
  stop ??= watch();

  return () => {
    listeners.delete(listener);

    if (listeners.size > 0) return;
    stop?.();
    stop = undefined;
  };
}

export function useToday(): number {
  return useSyncExternalStore(onDayChange, today);
}
