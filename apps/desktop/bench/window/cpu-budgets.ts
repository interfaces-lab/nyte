import type { HiddenRun } from "./hidden-bench.ts";

export const UNSEEN_SHARE_OF_VISIBLE = 0.18;

type Measured = Pick<HiddenRun, "mode" | "throttling" | "cpuPercent">;

export function checkUnseenCpu(runs: readonly Measured[]): string[] {
  const visible = runs.find((run) => run.mode === "visible")?.cpuPercent.renderer;

  if (visible === undefined) return [];
  const limit = Math.round(visible * UNSEEN_SHARE_OF_VISIBLE * 10) / 10;

  return runs
    .filter((run) => run.mode !== "visible" && run.throttling && run.cpuPercent.renderer > limit)
    .map(
      (run) =>
        `renderer CPU while streaming into a ${run.mode} window: measured ${String(run.cpuPercent.renderer)}%, budget ${String(limit)}% (${String(UNSEEN_SHARE_OF_VISIBLE * 100)}% of the visible window's ${String(visible)}%)`,
    );
}
