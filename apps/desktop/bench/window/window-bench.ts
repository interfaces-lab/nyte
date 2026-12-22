import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import { cpus, release } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { serveRenderer } from "./bench-app.ts";
import { browserSession } from "./browser-bench.ts";
import type { BrowserReport } from "./browser-bench.ts";
import { launch, memory, readyWindow } from "./bench-driver.ts";
import type { BenchOptions, Context, MemoryRow, Section } from "./bench-driver.ts";
import { nyteBinary, scratchFolder, seed, startServer } from "./bench-server.ts";
import { hiddenRuns } from "./hidden-bench.ts";
import type { HiddenRun } from "./hidden-bench.ts";
import { coldLaunches, newWindows, saveLayout } from "./reveal-bench.ts";
import type { RevealSummary } from "./reveal-bench.ts";
import { memorySession } from "./memory-bench.ts";
import type { MemoryReport } from "./memory-bench.ts";
import { splashRuns } from "./splash-bench.ts";
import type { SplashReport } from "./splash-bench.ts";

const execute = promisify(execFile);

/** A window bench run's results. Each optional field is there only when its section ran. */
export interface Report {
  /** The name the run was given, to tell runs apart. */
  readonly label: string;
  /** When the run finished, as an ISO 8601 time. */
  readonly at: string;
  readonly machine: { readonly os: string; readonly cpu: string };
  /** How many chats the server was seeded with. */
  readonly seeded: { readonly short: number; readonly long: number; readonly longTurns: number };
  readonly reveal?: {
    readonly cold: RevealSummary;
    readonly newWindow: RevealSummary;
    readonly newWindowWithChat: RevealSummary;
    readonly codeWindow: RevealSummary;
  };
  readonly splash?: SplashReport;
  readonly memory?: MemoryReport;
  /** Each process's memory with one window open and idle. */
  readonly idle?: readonly MemoryRow[];
  readonly hidden?: readonly HiddenRun[];
  readonly browser?: BrowserReport;
  /** Whether the app quit by itself once the sections were done, rather than being killed. */
  readonly quit: boolean;
}

const SEED = { short: 40, long: 3, longTurns: 30 };

async function screenLocked(): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  const { stdout } = await execute("ioreg", ["-n", "Root", "-d1"]);

  return stdout.includes('"CGSSessionScreenIsLocked"=Yes');
}

/**
 * Runs the window bench: it builds or finds `nyte`, starts a seeded server and a renderer server,
 * and runs each section the options ask for against the real app. It cleans up its scratch
 * folders when done. Throws when the Mac's screen is locked, since macOS draws no windows then.
 */
export async function runWindowBench(label: string, options: BenchOptions): Promise<Report> {
  if (await screenLocked()) {
    throw new Error(
      "The screen is locked, and macOS draws no window while it is. Unlock it and run again.",
    );
  }
  const scratch = await scratchFolder("build-");
  const nyte = await nyteBinary(scratch);

  console.log(`nyte: ${nyte}`);
  const server = await startServer(nyte);
  const renderer = await serveRenderer(options.renderer);
  const userData = await scratchFolder("userdata-");
  const wants = (section: Section): boolean => options.sections.includes(section);

  try {
    const seeded = await seed(server, SEED);

    console.log(
      `seeded ${String(seeded.short.length + seeded.long.length)} chats in ${server.home}`,
    );
    const context: Context = { options, server, renderer, userData, seeded };

    await saveLayout(context);
    const cold = wants("reveal") ? await coldLaunches(context) : undefined;
    const splash = wants("splash") ? await splashRuns(context) : undefined;
    const app = await launch(context, "session");
    let done: Omit<Report, "quit">;
    let quit = false;

    try {
      const { record } = await readyWindow(app, "session", ["sidebar", "transcript"]);
      const opened = wants("reveal") ? await newWindows(context, app, record.id) : undefined;

      await sleep(3000);
      const idle = await memory(app, record.id);
      const hidden = wants("hidden") ? await hiddenRuns(context, app, record.id) : undefined;
      const browser = wants("browser") ? await browserSession(context, app, record.id) : undefined;
      const session = wants("memory") ? await memorySession(context, app, record.id) : undefined;

      done = {
        label,
        at: new Date().toISOString(),
        machine: { os: `${process.platform} ${release()}`, cpu: cpus()[0]?.model ?? "unknown" },
        seeded: SEED,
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
        ...(session === undefined ? {} : { memory: session }),
        idle,
        ...(hidden === undefined ? {} : { hidden }),
        ...(browser === undefined ? {} : { browser }),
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
