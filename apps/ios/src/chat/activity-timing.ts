import { useEffect, useEffectEvent, useState } from "react";
import { useClockValue } from "../computers/second-clock.ts";

const MIN_DWELL = 800;
const MINUTE = 60_000;

export function activityDelay(shownAt: number, now: number): number {
  return Math.max(0, MIN_DWELL - (now - shownAt));
}

export function activityElapsed(startedAt: number, now: number): number {
  const elapsed = Math.max(0, now - startedAt);
  return elapsed - (elapsed % MINUTE);
}

/** One shared clock, with no re-render until the next whole minute. */
export function useActivityElapsed(startedAt: number | undefined): number {
  return useClockValue(startedAt !== undefined, (time) =>
    startedAt === undefined ? 0 : activityElapsed(startedAt, time),
  );
}

/** Only routine work uses this hook. Skip superseded labels without delaying the next deadline. */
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
