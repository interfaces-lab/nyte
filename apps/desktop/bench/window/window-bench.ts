import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import { cpus, release } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { serveRenderer } from "./bench-app.ts";
import { browserSession } from "./browser-bench.ts";
import type { BrowserReport } from "./browser-bench.ts";
import { codeSession } from "./code-bench.ts";
import type { CodeReport } from "./code-bench.ts";
import { launch as launchBuilt, memory, readyWindow } from "./bench-driver.ts";
import type { BenchOptions, Context, MemoryRow, Section } from "./bench-driver.ts";
import { nyteBinary, scratchFolder, seed, startServer } from "./bench-server.ts";
import { launches } from "./launch-bench.ts";
import type { LaunchReport } from "./launch-bench.ts";
import { hiddenRuns } from "./hidden-bench.ts";
import type { HiddenRun } from "./hidden-bench.ts";
import { coldLaunches, newWindows, saveLayout } from "./reveal-bench.ts";
import type { RevealSummary } from "./reveal-bench.ts";
import { memorySession } from "./memory-bench.ts";
import { onboardingRuns } from "./onboarding-bench.ts";
import type { OnboardingReport } from "./onboarding-bench.ts";
import type { MemoryReport } from "./memory-bench.ts";
import { settingsOpens, warmSettingsWindow } from "./settings-bench.ts";
import type { SettingsReport } from "./settings-bench.ts";
import { splashRuns } from "./splash-bench.ts";
import type { SplashReport } from "./splash-bench.ts";

const execute = promisify(execFile);

export interface Report {
  readonly label: string;
  readonly at: string;
  readonly machine: { readonly os: string; readonly cpu: string };
  readonly seeded: { readonly short: number; readonly long: number; readonly longTurns: number };
  readonly reveal?: {
    readonly cold: RevealSummary;
    readonly newWindow: RevealSummary;
    readonly newWindowWithChat: RevealSummary;
    readonly codeWindow: RevealSummary;
  };
  readonly launch?: LaunchReport;
  readonly splash?: SplashReport;
  readonly settings?: SettingsReport;
  readonly memory?: MemoryReport;
  readonly idle?: readonly MemoryRow[];
  readonly hidden?: readonly HiddenRun[];
  readonly browser?: BrowserReport;
  readonly onboarding?: OnboardingReport;
  readonly code?: CodeReport;
  readonly quit: boolean;
}

const SEED = { short: 40, long: 3, longTurns: 30 };

async function screenLocked(): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  const { stdout } = await execute("ioreg", ["-n", "Root", "-d1"]);

  return stdout.includes('"CGSSessionScreenIsLocked"=Yes');
}

export async function runWindowBench(label: string, options: BenchOptions): Promise<Report> {
  if (await screenLocked()) {
    throw new Error(
      "The screen is locked, and macOS draws no window while it is. Unlock it and run again.",
    );
  }
  const wants = (section: Section): boolean => options.sections.includes(section);
  const about = {
    label,
    at: new Date().toISOString(),
    machine: { os: `${process.platform} ${release()}`, cpu: cpus()[0]?.model ?? "unknown" },
    seeded: SEED,
  };
  const launch = wants("launch") ? { launch: await launches(options) } : {};

  if (options.sections.every((section) => section === "launch")) {
    return { ...about, ...launch, quit: true };
  }
  const scratch = await scratchFolder("build-");
  const nyte = await nyteBinary(scratch);

  console.log(`nyte: ${nyte}`);
  const server = await startServer(nyte);
  const renderer = await serveRenderer(options.renderer);
  const userData = await scratchFolder("userdata-");

  try {
    const seeded = await seed(server, SEED);

    console.log(
      `seeded ${String(seeded.short.length + seeded.long.length)} chats in ${server.home}`,
    );
    const context: Context = { options, server, renderer, userData, seeded };

    await saveLayout(context);
    const cold = wants("reveal") ? await coldLaunches(context) : undefined;
    const splash = wants("splash") ? await splashRuns(context) : undefined;
    const onboarding = wants("onboarding") ? await onboardingRuns(context) : undefined;
    const app = await launchBuilt(context, "session");
    let done: Omit<Report, "quit">;
    let quit = false;

    try {
      const { record } = await readyWindow(app, "session", ["sidebar", "transcript"]);

      await warmSettingsWindow(app);
      const settings = wants("settings") ? await settingsOpens(context, app, record.id) : undefined;
      const opened = wants("reveal") ? await newWindows(context, app, record.id) : undefined;

      await sleep(3000);
      const idle = await memory(app, record.id);
      const hidden = wants("hidden") ? await hiddenRuns(context, app, record.id) : undefined;
      const browser = wants("browser") ? await browserSession(context, app, record.id) : undefined;
      const code = wants("code") ? await codeSession(context, app, record.id) : undefined;
      const session = wants("memory") ? await memorySession(context, app, record.id) : undefined;

      done = {
        ...about,
        ...launch,
        ...(cold === undefined || opened === undefined
          ? {}
          : {
              reveal: {
                cold,
                newWindow: opened.blank,
                newWindowWithChat: opened.chat,
                codeWindow: opened.code,
              },
            }),
        ...(splash === undefined ? {} : { splash }),
        ...(settings === undefined ? {} : { settings }),
        ...(session === undefined ? {} : { memory: session }),
        idle,
        ...(hidden === undefined ? {} : { hidden }),
        ...(browser === undefined ? {} : { browser }),
        ...(onboarding === undefined ? {} : { onboarding }),
        ...(code === undefined ? {} : { code }),
      };
    } finally {
      quit = await app.close();
    }

    return { ...done, quit };
  } finally {
    await renderer.close();
    await server.stop();
    await rm(userData, { recursive: true, force: true });
    await rm(scratch, { recursive: true, force: true });
  }
}
