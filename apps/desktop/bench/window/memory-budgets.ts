import type { MemoryReport, MemorySample } from "./memory-bench.ts";

export const WARM_POOL_LIMIT = 6;

/** The first round fills caches, and growth is measured between the ones after it. */
export const FEWEST_ROUNDS = 3;

const MAIN_AND_HIDDEN_SETTINGS = 2;

export interface Breach {
  readonly budget: string;
  readonly scenario: string;
  readonly measured: number;
  readonly limit: number;
  readonly unit: "MB" | "MB a round" | "windows" | "web contents";
}

type Measure = "Browser" | "renderer (windows)" | "renderer (browser guests)" | "GPU IOSurface";

type Growth = "main heap" | "window heap" | "GPU IOSurface";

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

  if (rounds.length < 2) {
    throw new Error(
      `The memory session has ${String(rounds.length)} rounds after the first, and the growth budgets compare at least 2: run ${String(FEWEST_ROUNDS)} rounds or more.`,
    );
  }
  for (const sample of [idle, ...rounds, closed]) {
    for (const { pid, role, footprintMB, categories } of sample.processes) {
      if (footprintMB === null || (role === "GPU" && Object.keys(categories).length === 0)) {
        throw new Error(
          `\`footprint\` gave no memory for ${role}, process ${String(pid)}, in the sample "${sample.label}", so the budgets can't be checked.`,
        );
      }
    }
  }

  over({
    budget: "windows left once everything is closed",
    scenario: "closed back to one window",
    measured: closed.main.windows,
    limit: MAIN_AND_HIDDEN_SETTINGS,
    unit: "windows",
  });
  over({
    budget: "app windows' web contents left once everything is closed",
    scenario: "closed back to one window",
    measured: closed.main.webContents["window"] ?? 0,
    limit: MAIN_AND_HIDDEN_SETTINGS,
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

export function describeBreach(breach: Breach): string {
  return `${breach.budget} (${breach.scenario}): measured ${String(breach.measured)} ${breach.unit}, budget ${String(breach.limit)} ${breach.unit}`;
}
