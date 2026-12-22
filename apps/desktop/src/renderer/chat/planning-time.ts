import { useLayoutEffect, useRef, useState } from "react";

/** How long a gap lasts before the live row says it is planning. */
export const PLANNING_DELAY_MS = 200;

/** How long streamed text stops growing before the live row says the agent is planning. */
export const QUIET_WRITING_MS = 1000;

/** How long planning lasts before the live row says it is taking longer. */
export const SLOW_PLANNING_MS = 15_000;

export function usePlanningTime(planning: boolean, newest: string): number {
  const [elapsed, setElapsed] = useState({ newest, ms: 0 });
  const started = useRef<{ newest: string; at: number }>(undefined);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- planning timers since the newest progress
  useLayoutEffect(() => {
    if (!planning) return undefined;
    const now = performance.now();
    if (started.current?.newest !== newest) started.current = { newest, at: now };
    const passed = now - started.current.at;

    if (passed >= PLANNING_DELAY_MS) setElapsed({ newest, ms: passed });

    const timers = [PLANNING_DELAY_MS, QUIET_WRITING_MS, SLOW_PLANNING_MS].flatMap((ms) =>
      ms > passed ? [window.setTimeout(() => setElapsed({ newest, ms }), ms - passed)] : [],
    );

    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [planning, newest]);

  return planning && elapsed.newest === newest ? elapsed.ms : 0;
}
