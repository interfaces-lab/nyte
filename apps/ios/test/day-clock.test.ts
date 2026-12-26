import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { onDayChange, today } from "../src/ui/day-clock.ts";
import { returnToApp } from "./react-native-stub.ts";

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 0, 1, 23, 59, 50) });
});

afterEach(() => {
  vi.useRealTimers();
});

it("turns the day at midnight, and on a return to an app that slept through it", () => {
  const days: number[] = [];
  const stop = onDayChange(() => days.push(today()));
  const second = new Date(2026, 0, 2).getTime();
  const fourth = new Date(2026, 0, 4).getTime();

  vi.advanceTimersByTime(9000);
  expect(days).toEqual([]);
  vi.advanceTimersByTime(1000);
  expect(days).toEqual([second]);

  vi.setSystemTime(new Date(2026, 0, 4, 9));
  returnToApp();
  expect(days).toEqual([second, fourth]);

  stop();
  returnToApp();
  expect(days).toHaveLength(2);
  expect(vi.getTimerCount()).toBe(0);
});
