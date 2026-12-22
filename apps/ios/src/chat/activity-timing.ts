import { useEffect, useEffectEvent, useState } from "react";
import { useClockValue } from "../ui/second-clock.ts";

const MIN_DWELL = 800;
const MINUTE = 60_000;

function activityDelay(shownAt: number, now: number): number {
  return Math.max(0, MIN_DWELL - (now - shownAt));
}

function activityElapsed(startedAt: number, now: number): number {
  const elapsed = Math.max(0, now - startedAt);
  return elapsed - (elapsed % MINUTE);
}

export function useActivityElapsed(startedAt: number | undefined): number {
  return useClockValue(startedAt !== undefined, (time) =>
    startedAt === undefined ? 0 : activityElapsed(startedAt, time),
  );
}

export function useActivityLabel(label: string): string {
  const [shown, setShown] = useState(() => ({ label, at: performance.now() }));
  const pending = label !== shown.label;
  const reveal = useEffectEvent(() => setShown({ label, at: performance.now() }));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- a single wakeup per displayed label while a newer label is waiting
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => reveal(), activityDelay(shown.at, performance.now()));
    return () => clearTimeout(timer);
  }, [pending, shown.at]);

  return shown.label;
}
