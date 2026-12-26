import { expect, test } from "vitest";
import type { MemoryReport, MemorySample } from "./memory-bench.ts";
import { BUDGETS, checkMemory, describeBreach } from "./memory-budgets.ts";

function sample(
  label: string,
  sizes: { readonly window: number; readonly ioSurface: number; readonly windowHeap: number },
  webContents: Readonly<Record<string, number>> = { window: 2 },
): MemorySample {
  return {
    label,
    at: 0,
    processes: [
      { pid: 1, role: "GPU", footprintMB: 200, categories: { IOSurface: sizes.ioSurface } },
    ],
    totals: { Browser: 70, GPU: 200, "renderer (windows)": sizes.window },
    idleCpu: {},
    main: { windows: 2, webContents, heapMB: 8 },
    windowHeapMB: sizes.windowHeap,
  };
}

function session(
  after: Partial<Parameters<typeof sample>[1]> = {},
  holds?: Record<string, number>,
): MemoryReport {
  const idle = { window: 110, ioSurface: 80, windowHeap: 22 };

  return {
    rounds: 3,
    samples: [
      sample("idle", idle),
      sample("round 1", { window: 160, ioSurface: 200, windowHeap: 44 }),
      sample("round 2", { window: 165, ioSurface: 230, windowHeap: 45 }),
      sample("round 3", { window: 168, ioSurface: 220, windowHeap: 46, ...after }),
      sample("a while after", { window: 160, ioSurface: 220, windowHeap: 46, ...after }, holds),
    ],
  };
}

test("a session that settles back within its budgets breaches none, absolute ones included", () => {
  expect(checkMemory(session(), true)).toEqual([]);
});

test("a heap that keeps growing each round breaches its budget, naming what grew and by how much", () => {
  const breaches = checkMemory(
    session({ windowHeap: 44 + 2 * (BUDGETS.growthPerRoundMB["window heap"] + 1) }),
    false,
  );

  expect(breaches.map(describeBreach)).toEqual([
    `window heap added each round after the first (3 rounds after the first): measured ${String(BUDGETS.growthPerRoundMB["window heap"] + 1)} MB a round, budget ${String(BUDGETS.growthPerRoundMB["window heap"])} MB a round`,
  ]);
});

test("a window or a guest left behind after closing everything breaches its count", () => {
  const breaches = checkMemory(session({}, { window: 3, webview: 7 }), false);

  expect(breaches.map((breach) => [breach.budget, breach.measured, breach.limit])).toEqual([
    ["app windows' web contents left once everything is closed", 3, 2],
    ["browser guests left once everything is closed (the agent's warm pool)", 7, 6],
  ]);
});

test("absolute budgets hold only where they were measured", () => {
  const big = session({ window: 400 });

  expect(
    checkMemory(big, false).some((breach) => breach.budget === "renderer (windows) footprint"),
  ).toBe(false);
  expect(
    checkMemory(big, true).some((breach) => breach.budget === "renderer (windows) footprint"),
  ).toBe(true);
});

test("a session whose memory couldn't be read is refused, naming the process and the sample", () => {
  const report = session();
  const unread = (label: string): MemoryReport => ({
    ...report,
    samples: report.samples.map((one) =>
      one.label === label
        ? { ...one, processes: one.processes.map((each) => ({ ...each, footprintMB: null })) }
        : one,
    ),
  });

  for (const label of ["idle", "round 2", "a while after"]) {
    expect(() => checkMemory(unread(label), false)).toThrow(
      `GPU, process 1, in the sample "${label}"`,
    );
  }
});

test("a session of too few rounds to compare is refused", () => {
  const report = session();
  const short = {
    rounds: 2,
    samples: report.samples.filter(({ label }) => !["round 2", "round 3"].includes(label)),
  };

  expect(() => checkMemory(short, true)).toThrow("run 3 rounds or more");
});
