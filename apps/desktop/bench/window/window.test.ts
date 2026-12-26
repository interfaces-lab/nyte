import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { HIDDEN_MODES, SECTIONS } from "./bench-driver.ts";
import type { HiddenMode, Section } from "./bench-driver.ts";
import { checkUnseenCpu } from "./cpu-budgets.ts";
import { checkMemory, describeBreach, FEWEST_ROUNDS } from "./memory-budgets.ts";
import { summary } from "./summary.ts";
import { runWindowBench } from "./window-bench.ts";

const MEASURE_MS = 40 * 60_000;

const CALIBRATED_ON = "Apple M4 Pro";
const label = process.env["WINDOW_BENCH"] ?? "";
const count = (name: string, fallback: number): number =>
  Number(process.env[name] ?? "") || fallback;

function modes(names: string | undefined): readonly HiddenMode[] {
  if (names === undefined) return HIDDEN_MODES;

  return names.split(",").map((name) => {
    const mode = HIDDEN_MODES.find((known) => known === name);

    if (mode === undefined) throw new Error(`WINDOW_BENCH_MODES takes ${HIDDEN_MODES.join(", ")}`);

    return mode;
  });
}

function sections(names: string | undefined): readonly Section[] {
  if (names === undefined) {
    return SECTIONS.filter((section) => section !== "code" && section !== "launch");
  }

  return names.split(",").map((name) => {
    const section = SECTIONS.find((known) => known === name);

    if (section === undefined) {
      throw new Error(`WINDOW_BENCH_SECTIONS takes ${SECTIONS.join(", ")}`);
    }

    return section;
  });
}

function rounds(): number {
  const given = count("WINDOW_BENCH_ROUNDS", FEWEST_ROUNDS);

  if (given < FEWEST_ROUNDS) {
    throw new Error(
      `WINDOW_BENCH_ROUNDS takes ${String(FEWEST_ROUNDS)} or more: the memory budgets compare the rounds after the first`,
    );
  }

  return given;
}

describe.skipIf(label === "")(
  "how windows reveal and how a hidden window keeps up (set WINDOW_BENCH=<label> to measure)",
  () => {
    test(
      "cold launches, new windows, and a stream into a hidden window",
      { timeout: MEASURE_MS },
      async () => {
        const kept = resolve(import.meta.dirname, "../../out/bench/window", label);
        const out = `${kept}.partial`;

        await rm(out, { recursive: true, force: true });
        await mkdir(out, { recursive: true });
        const report = await runWindowBench(label, {
          out,
          coldLaunches: count("WINDOW_BENCH_COLD", 12),
          newWindows: count("WINDOW_BENCH_NEW", 10),
          hiddenMs: count("WINDOW_BENCH_HIDDEN_MS", 8000),
          sections: sections(process.env["WINDOW_BENCH_SECTIONS"]),
          modes: modes(process.env["WINDOW_BENCH_MODES"]),
          rounds: rounds(),
          renderer: process.env["WINDOW_BENCH_RENDERER"],
        });

        await writeFile(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
        await writeFile(join(out, "summary.txt"), `${summary(report)}\n`);
        await rm(kept, { recursive: true, force: true });
        await rename(out, kept);
        console.log(`${summary(report)}\nreport: ${join(kept, "report.json")}`);

        const absolute =
          process.env["WINDOW_BENCH_ABSOLUTE"] === "1" || report.machine.cpu === CALIBRATED_ON;
        const breaches = [
          ...checkUnseenCpu(report.hidden ?? []),
          ...(report.memory === undefined
            ? []
            : checkMemory(report.memory, absolute).map(describeBreach)),
        ];

        await writeFile(
          join(kept, "budgets.txt"),
          `${breaches.join("\n") || "within every budget"}\n`,
        );
        expect(breaches, `over budget:\n${breaches.join("\n")}`).toEqual([]);
        expect(report.browser?.failures ?? []).toEqual([]);
        expect(report.quit, "the app hung when it quit").toBe(true);
        if (report.launch === undefined) expect(report.idle?.length).toBeGreaterThan(0);
        expect(report.launch?.cold.emptyFrames ?? 0, "frames shown before their content").toBe(0);
      },
    );
  },
);
