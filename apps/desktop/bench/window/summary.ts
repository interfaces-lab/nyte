import { codeLines } from "./code-bench.ts";
import type { LaunchReport } from "./launch-bench.ts";
import type { HiddenRun } from "./hidden-bench.ts";
import type { MemoryReport } from "./memory-bench.ts";
import { onboardingLines } from "./onboarding-bench.ts";
import type { RevealSummary } from "./reveal-bench.ts";
import type { SplashReport } from "./splash-bench.ts";
import type { Report } from "./window-bench.ts";
import { spread } from "./window-report.ts";
import type { Spread } from "./window-report.ts";

const ms = (spread: Spread): string =>
  `median ${String(spread.median)} / p90 ${String(spread.p90)} / max ${String(spread.max)} ms`;

function revealLine(name: string, summary: RevealSummary): string {
  return `${name.padEnd(22)} splash ${String(summary.splashShown)}/${String(summary.runs.length)}; hidden (created→show) ${ms(summary.createdToShowMs)}; gate→ready ${ms(summary.gateToReadyMs)}; gate→hand-over ${ms(summary.gateToHandOverMs)}; ready-to-show→gate ${ms(summary.readyToShowToGateMs)}; splash on screen ${ms(summary.splashMs)}; empty frames ${String(summary.emptyFrames)}`;
}

function splashLines(splash: SplashReport): string[] {
  return [
    revealLine("slow server", splash.slow),
    revealLine("server not up yet", splash.starting),
    `starting page while down: ${String(splash.startingPage.blank)} of ${String(splash.startingPage.sampled)} captures had no mark; centre coverage ${ms(splash.startingPage.coverage).replaceAll(" ms", "")}`,
    ...splash.looks.map(
      (look) =>
        `${look.theme} theme: mark lightness ${ms(look.markLightness).replaceAll(" ms", "")}; recording ${look.recording === undefined ? "none" : `${look.recording.movie} (${look.recording.strip ?? "no strip"}): ${String(look.recording.frames)} frames over ${String(look.recording.seconds)} s with the mark up, longest still ${String(look.recording.longestStillMs)} ms at ${String(look.recording.stillAt)} s`}; ${look.screenshots.join(", ")}`,
    ),
  ];
}

function launchLines({ first, cold, runs }: LaunchReport): string[] {
  const loads = spread(runs.map((run) => run.load));

  return [
    `launch with no server running: splash in ${String(cold.splashes)} of ${String(cold.launches)}, empty frames ${String(cold.emptyFrames)}, page start to content ${ms(cold.pageToContentMs)}, load median ${String(loads.median)} / max ${String(loads.max)}`,
    `  ${"ms after the app's process starts".padEnd(34)}${"median".padStart(8)}${"p90".padStart(8)}${"first".padStart(8)}`,
    ...Object.entries(cold.steps).map(
      ([name, step]) =>
        `  ${name.padEnd(34)}${String(step.median).padStart(8)}${String(step.p90).padStart(8)}${String(first.steps[name] ?? "-").padStart(8)}`,
    ),
  ];
}

function memoryLines(memory: MemoryReport): string[] {
  const kinds = [
    ...new Set(memory.samples.flatMap((sample) => Object.keys(sample.totals))),
  ].toSorted();
  const gpu = (sample: MemoryReport["samples"][number]): string => {
    const process = sample.processes.find((one) => one.role === "GPU");

    return Object.entries(process?.categories ?? {})
      .filter(([name]) => name.includes("IOSurface") || name.includes("graphics"))
      .map(
        ([name, size]) =>
          `${name.replace("Owned physical footprint (unmapped) ", "unmapped ")} ${String(size)}`,
      )
      .join(", ");
  };

  return [
    `memory over a ${String(memory.rounds)}-round session (footprint MB by process kind; main's windows / web contents):`,
    `  ${"sample".padEnd(28)}${kinds.map((name) => name.padEnd(28)).join("")}main holds`,
    ...memory.samples.map(
      (sample) =>
        `  ${sample.label.padEnd(28)}${kinds.map((name) => String(sample.totals[name] ?? "-").padEnd(28)).join("")}${String(sample.main.windows)} windows, ${JSON.stringify(sample.main.webContents)}, main heap ${String(sample.main.heapMB)} MB, window heap ${String(sample.windowHeapMB)} MB; GPU ${gpu(sample)}; idle CPU % ${JSON.stringify(sample.idleCpu)}`,
    ),
  ];
}

function hiddenLine(run: HiddenRun): string {
  return `  ${`${run.mode}/${run.throttling ? "throttled" : "unthrottled"}`.padEnd(22)} cpu renderer ${String(run.cpuPercent.renderer)}% gpu ${String(run.cpuPercent.gpu)}% main ${String(run.cpuPercent.browser)}%; lag visible p90 ${String(run.lagVisibleMs.p90)} ms, hidden p90 ${String(run.lagHiddenMs.p90)} ms; first frame ${String(run.reveal.firstFrameMs)} ms after reveal, ${String(run.reveal.firstFrameWordsBehind)} words behind, ${String(run.reveal.firstFrameDistanceFromEnd)} px from end; canvas ${String(run.canvasVisible.ms)} ms/${String(run.canvasVisible.height)} px visible, ${String(run.canvasHidden.ms)} ms/${String(run.canvasHidden.height)} px hidden`;
}

export function summary(report: Report): string {
  return [
    `window bench "${report.label}" on ${report.machine.cpu}, ${report.machine.os}`,
    ...(report.reveal === undefined
      ? []
      : [
          revealLine("cold launch", report.reveal.cold),
          revealLine("new window", report.reveal.newWindow),
          revealLine("new window with chat", report.reveal.newWindowWithChat),
          revealLine("code window", report.reveal.codeWindow),
        ]),
    ...(report.launch === undefined ? [] : launchLines(report.launch)),
    ...(report.splash === undefined ? [] : splashLines(report.splash)),
    ...(report.settings === undefined
      ? []
      : [
          `${"settings".padEnd(22)} asked→show ${ms(report.settings.askedToShowMs)}; show→frame ${ms(report.settings.showToFrameMs)}`,
        ]),
    ...(report.idle === undefined
      ? []
      : [
          "memory at idle, one window:",
          ...report.idle.map(
            (row) =>
              `  ${row.role.padEnd(34)} working set ${String(row.workingSetMB)} MB, footprint ${String(row.footprintMB)} MB`,
          ),
        ]),
    ...(report.memory === undefined ? [] : memoryLines(report.memory)),
    ...(report.hidden === undefined
      ? []
      : ["streaming while not in sight:", ...report.hidden.map(hiddenLine)]),
    ...(report.browser === undefined
      ? []
      : [
          `agent browser: ${String(report.browser.checks - report.browser.failures.length)} of ${String(report.browser.checks)} checks; ten clicks ${String(report.browser.tenCallsMs)} ms in ten calls, ${String(report.browser.tenStepsMs)} ms in one`,
          ...report.browser.failures,
        ]),
    ...(report.onboarding === undefined ? [] : onboardingLines(report.onboarding)),
    ...(report.code === undefined ? [] : codeLines(report.code)),
    ...(report.quit ? [] : ["the app didn't quit in 15 s and was killed"]),
  ].join("\n");
}
