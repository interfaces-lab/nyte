import type { MemoryReport, MemorySample } from "./memory-bench.ts";

/** How many pages an agent's browser keeps warm once nothing shows them (`WARM_POOL_LIMIT` in main). */
export const WARM_POOL_LIMIT = 6;

/** A budget the session went over. */
export interface Breach {
  /** What the budget limits. */
  readonly budget: string;
  /** The point in the session it was measured at. */
  readonly scenario: string;
  readonly measured: number;
  readonly limit: number;
  readonly unit: "MB" | "MB a round" | "windows" | "web contents";
}

type Measure = "Browser" | "renderer (windows)" | "renderer (browser guests)" | "GPU IOSurface";

type Growth = "main heap" | "window heap" | "GPU IOSurface";

/**
 * The budgets a long session has to stay inside.
 *
 * The portable ones compare a run with itself, so they hold on any Mac: what is left once
 * everything is closed against idle, and what each round adds after the first. The absolute ones
 * are this repository's measured Apple silicon numbers with room to spare, and hold only on a
 * machine like it.
 */
export const BUDGETS: {
  readonly closedOverIdleMB: readonly (readonly [Measure, number])[];
  readonly growthPerRoundMB: Readonly<Record<Growth, number>>;
  readonly absoluteMB: {
    readonly idle: readonly (readonly [Measure, number])[];
    readonly session: readonly (readonly [Measure, number])[];
  };
} = {
  closedOverIdleMB: [
    ["Browser", 40],
    ["renderer (windows)", 100],
    ["GPU IOSurface", 230],
  ],
  growthPerRoundMB: { "main heap": 1, "window heap": 4, "GPU IOSurface": 90 },
  absoluteMB: {
    idle: [
      ["Browser", 110],
      ["renderer (windows)", 170],
      ["GPU IOSurface", 160],
    ],
    session: [
      ["Browser", 130],
      ["renderer (windows)", 280],
      ["renderer (browser guests)", 220],
      ["GPU IOSurface", 420],
    ],
  },
};

function measure(sample: MemorySample, name: Measure): number {
  if (name === "GPU IOSurface") {
    return sample.processes.find((one) => one.role === "GPU")?.categories["IOSurface"] ?? 0;
  }

  return sample.totals[name] ?? 0;
}

function find(report: MemoryReport, label: string): MemorySample | undefined {
  return report.samples.find((sample) => sample.label === label);
}

/**
 * Checks a session against the budgets and returns each one it went over. `absolute` adds the
 * budgets only this repository's machine meets. Throws when the session has no idle sample or no
 * sample after closing, since then it didn't finish.
 */
export function checkMemory(report: MemoryReport, absolute: boolean): Breach[] {
  const breaches: Breach[] = [];
  const over = (breach: Breach): void => {
    if (breach.measured > breach.limit) breaches.push(breach);
  };
  const idle = find(report, "idle");
  const closed = find(report, "a while after");
  const rounds = report.samples.filter((sample) => /^round \d+$/u.test(sample.label));

  if (idle === undefined || closed === undefined) {
    throw new Error(
      "The memory session has no idle sample or none after closing; it didn't finish.",
    );
  }

  over({
    budget: "windows left once everything is closed",
    scenario: "closed back to one window",
    measured: closed.main.windows,
    limit: 1,
    unit: "windows",
  });
  over({
    budget: "app windows' web contents left once everything is closed",
    scenario: "closed back to one window",
    measured: closed.main.webContents["window"] ?? 0,
    limit: 1,
    unit: "web contents",
  });
  over({
    budget: "browser guests left once everything is closed (the agent's warm pool)",
    scenario: "closed back to one window",
    measured: closed.main.webContents["webview"] ?? 0,
    limit: WARM_POOL_LIMIT,
    unit: "web contents",
  });

  for (const [name, limit] of BUDGETS.closedOverIdleMB) {
    over({
      budget: `${name} once everything is closed, over idle`,
      scenario: "closed back to one window",
      measured: Math.round((measure(closed, name) - measure(idle, name)) * 10) / 10,
      limit,
      unit: "MB",
    });
  }

  const first = rounds[0];
  const last = rounds.at(-1);

  if (first !== undefined && last !== undefined && rounds.length > 1) {
    const per = (from: number, to: number): number =>
      Math.round(((to - from) / (rounds.length - 1)) * 10) / 10;
    const grown: Readonly<Record<Growth, number>> = {
      "main heap": per(first.main.heapMB, last.main.heapMB),
      "window heap": per(first.windowHeapMB ?? 0, last.windowHeapMB ?? 0),
      "GPU IOSurface": per(measure(first, "GPU IOSurface"), measure(last, "GPU IOSurface")),
    };

    for (const name of ["main heap", "window heap", "GPU IOSurface"] as const) {
      over({
        budget: `${name} added each round after the first`,
        scenario: `${String(rounds.length)} rounds after the first`,
        measured: grown[name],
        limit: BUDGETS.growthPerRoundMB[name],
        unit: "MB a round",
      });
    }
  }

  if (absolute) {
    for (const [scenario, budgets, samples] of [
      ["idle, one window", BUDGETS.absoluteMB.idle, [idle]],
      ["the long session, at its peak", BUDGETS.absoluteMB.session, rounds],
    ] as const) {
      for (const [name, limit] of budgets) {
        over({
          budget: `${name} footprint`,
          scenario,
          measured: Math.max(...samples.map((sample) => measure(sample, name))),
          limit,
          unit: "MB",
        });
      }
    }
  }

  return breaches;
}

/** Writes a breach as one line for a test failure or a report. */
export function describeBreach(breach: Breach): string {
  return `${breach.budget} (${breach.scenario}): measured ${String(breach.measured)} ${breach.unit}, budget ${String(breach.limit)} ${breach.unit}`;
}
