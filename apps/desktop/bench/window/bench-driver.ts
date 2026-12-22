import { execFile } from "node:child_process";
import { basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { IdChat, IdRun } from "@nyte-ai/sdk/server";
import { launchApp } from "./bench-app.ts";
import type { BenchApp, StaticRenderer } from "./bench-app.ts";
import type { BenchServer, SeededChats } from "./bench-server.ts";
import { revealTiming } from "./window-report.ts";
import type { Part, ProbeData, RevealTiming, WindowRecord } from "./window-report.ts";

const execute = promisify(execFile);

/** The wall-clock time in ms, with `performance.now()`'s precision, so it compares across processes. */
export const now = (): number => performance.timeOrigin + performance.now();

/** The ways the hidden section puts a window out of sight before it streams a reply. */
export const HIDDEN_MODES = ["visible", "hidden", "minimized", "covered"] as const;

/** One of {@link HIDDEN_MODES}. */
export type HiddenMode = (typeof HIDDEN_MODES)[number];

/** The parts of the window bench, in the order they run. */
export const SECTIONS = ["reveal", "splash", "hidden", "browser", "memory"] as const;

/** One of {@link SECTIONS}. */
export type Section = (typeof SECTIONS)[number];

/** What a window bench run measures and where it writes. */
export interface BenchOptions {
  /** Where the report and the pictures go. */
  readonly out: string;
  readonly sections: readonly Section[];
  /** How many times the reveal section launches the app cold. */
  readonly coldLaunches: number;
  /** How many new windows the reveal section opens in a running app. */
  readonly newWindows: number;
  /** How long the hidden section keeps a window out of sight while a reply streams. */
  readonly hiddenMs: number;
  readonly modes: readonly HiddenMode[];
  /** Rounds of the long session the memory section runs. */
  readonly rounds: number;
  /** A `vite build` output to serve in place of `out/renderer`, to measure another build. */
  readonly renderer: string | undefined;
}

/** What every section of a run shares. */
export interface Context {
  readonly options: BenchOptions;
  readonly server: BenchServer;
  readonly renderer: StaticRenderer;
  /** Electron's user data folder, which keeps the saved window layout between launches. */
  readonly userData: string;
  readonly seeded: SeededChats;
}

/**
 * Calls `read` every 25 ms until it returns a value, and resolves with it. It throws after
 * `timeoutMs`, naming `what` it was waiting for.
 */
export async function waitFor<T>(
  read: () => Promise<T | undefined>,
  what: string,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const value = await read();

    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await sleep(25);
  }
}

/** Reads what the app's main process has recorded about each of its windows. */
export async function records(app: BenchApp): Promise<WindowRecord[]> {
  return app.evaluate((_electron, _arg, main) => [...main.windows.values()]);
}

/** Sets the name the next window to open or show gives its pictures. */
export async function setPrefix(app: BenchApp, prefix: string): Promise<void> {
  await app.evaluate((_electron, name, main) => {
    main.prefix = name;
  }, prefix);
}

/** Reads the bench probe in page `id`, or undefined before the probe has loaded. */
export async function probe(app: BenchApp, id: number): Promise<ProbeData | undefined> {
  return app
    .inPage<ProbeData | null>(
      id,
      "window.__windowBench === undefined ? null : window.__windowBench.read()",
    )
    .then((read) => read ?? undefined);
}

/** Clicks the first element that matches `selector` in page `id`, waiting for it to appear. */
export async function click(app: BenchApp, id: number, selector: string): Promise<void> {
  const expression = `(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (element === null) return false;
    element.click();
    return true;
  })()`;

  await waitFor(
    async () => ((await app.inPage<boolean>(id, expression)) ? true : undefined),
    selector,
  );
}

/**
 * Waits for the window whose pictures are named `prefix` to paint every part in `needs` and to
 * take its picture at show. Returns its record, its probe and how long its reveal took.
 */
export async function readyWindow(
  app: BenchApp,
  prefix: string,
  needs: readonly Part[],
): Promise<{ record: WindowRecord; probe: ProbeData; timing: RevealTiming }> {
  const id = await waitFor(
    async () => (await records(app)).find((record) => record.prefix === prefix)?.id,
    `the ${prefix} window`,
  );
  const ready = await waitFor(
    async () => {
      const read = await probe(app, id);

      return read !== undefined && needs.every((part) => read.firsts[part]?.painted !== undefined)
        ? read
        : undefined;
    },
    `${needs.join(" and ")} in the ${prefix} window`,
  );
  const record = await waitFor(async () => {
    const found = (await records(app)).find((one) => one.id === id);

    return found !== undefined && found.shots.length > 0 ? found : undefined;
  }, `the ${prefix} window's picture at show`);
  const timing = revealTiming(record, ready, needs);

  if (timing === undefined) throw new Error(`The ${prefix} window never showed`);

  return { record, probe: ready, timing };
}

/** Closes the window that holds page `id` and waits until it has closed. */
export async function closeWindow(app: BenchApp, id: number): Promise<void> {
  await app.evaluate(async ({ BrowserWindow, webContents }, contents) => {
    const target = webContents.fromId(contents);
    const window = target === undefined ? null : BrowserWindow.fromWebContents(target);

    if (window === null || window.isDestroyed()) return;
    const closed = new Promise<void>((done) => {
      window.once("closed", () => done());
    });

    window.close();
    await closed;
  }, id);
}

/**
 * Launches the app for a section, with its first window's pictures named `prefix`. `where`
 * overrides the home and the user data folder. With `fromSocket`, pages come from the server
 * instead of the bench's renderer.
 */
export function launch(
  context: Context,
  prefix: string,
  where: { readonly home?: string; readonly userData?: string; readonly fromSocket?: boolean } = {},
): Promise<BenchApp> {
  return launchApp({
    home: where.home ?? context.server.home,
    userData: where.userData ?? context.userData,
    rendererPort: where.fromSocket === true ? undefined : context.renderer.port,
    shots: context.options.out,
    prefix,
  });
}

/** The file name of a window's first picture, or undefined when it has none. */
export function shotName(record: WindowRecord): string | undefined {
  const file = record.shots[0]?.file;

  return file === undefined ? undefined : basename(file);
}

/** One of the app's processes, as Electron's `getAppMetrics` reports it. */
export interface ProcessMetric {
  readonly pid: number;
  /** Electron's process type, such as "Browser", "Tab" or "GPU". */
  readonly type: string;
  readonly name: string | undefined;
  /** CPU time used since the process started, or null when Electron doesn't report it. */
  readonly cpuSeconds: number | null;
  readonly workingSetKB: number;
}

/** Reads every process of the app. */
export async function metrics(app: BenchApp): Promise<ProcessMetric[]> {
  return app.evaluate(({ app: electronApp }) =>
    electronApp.getAppMetrics().map((metric) => ({
      pid: metric.pid,
      type: metric.type,
      name: metric.name,
      cpuSeconds: metric.cpu.cumulativeCPUUsage ?? null,
      workingSetKB: metric.memory.workingSetSize,
    })),
  );
}

/** The process ID of page `id`'s renderer, or -1 when the page is gone. */
export async function rendererPid(app: BenchApp, id: number): Promise<number> {
  return app.evaluate(
    ({ webContents }, contents) => webContents.fromId(contents)?.getOSProcessId() ?? -1,
    id,
  );
}

/**
 * Reads a process's physical footprint in bytes with macOS's `footprint` tool, the figure
 * Activity Monitor shows as Memory. Returns null when the tool fails or prints no figure.
 */
export async function footprint(pid: number): Promise<number | null> {
  try {
    const { stdout } = await execute("footprint", [
      "--noCategories",
      "-f",
      "bytes",
      "-p",
      String(pid),
    ]);
    const match = /phys_footprint:\s+(\d+)\s+B/u.exec(stdout);

    return match?.[1] === undefined ? null : Number(match[1]);
  } catch {
    return null;
  }
}

/** One process's memory, for the report. */
export interface MemoryRow {
  /** What the process is, such as "renderer (main window)" or "GPU". */
  readonly role: string;
  readonly pid: number;
  readonly workingSetMB: number;
  /** The physical footprint, or null off macOS or when it couldn't be read. */
  readonly footprintMB: number | null;
}

/** Reads the memory of each of the app's processes. `mainId` is the main window's page. */
export async function memory(app: BenchApp, mainId: number): Promise<MemoryRow[]> {
  const main = await rendererPid(app, mainId);
  const rows = await metrics(app);
  const mb = (kb: number): number => Math.round(kb / 102.4) / 10;

  return Promise.all(
    rows.map(async (row) => {
      const bytes = process.platform === "darwin" ? await footprint(row.pid) : null;
      const role =
        row.pid === main
          ? "renderer (main window)"
          : row.type === "Tab"
            ? `renderer (other: ${row.name ?? "?"})`
            : `${row.type}${row.name === undefined ? "" : ` (${row.name})`}`;

      return {
        role,
        pid: row.pid,
        workingSetMB: mb(row.workingSetKB),
        footprintMB: bytes === null ? null : Math.round(bytes / 104_857.6) / 10,
      };
    }),
  );
}

const CANVAS_SOURCE = `export default function Bench() {
  return <div style={{ height: 240, padding: 16 }}>A bench canvas, 240 px tall.</div>;
}`;

/** How drawing one canvas went. */
export interface CanvasDraw {
  /** How long `canvas.render` took to answer. */
  readonly ms: number;
  /** The height the canvas reported, or null when it reported none. */
  readonly height: number | null;
  readonly errors: readonly string[];
}

/** Draws a small canvas into a run of `chat`, as the agent's `canvas_render` tool does, and times it. */
export async function drawCanvas(
  server: BenchServer,
  chat: IdChat,
  run: IdRun,
): Promise<CanvasDraw> {
  const started = now();
  const drawn = await server.engine.call("canvas.render", {
    chat,
    run,
    call: `call_${crypto.randomUUID()}`,
    title: "Bench canvas",
    source: CANVAS_SOURCE,
  });
  const ms = Math.round(now() - started);
  const read =
    drawn.canvas === undefined
      ? undefined
      : await server.owner.call("canvas.read", { chat, canvas: drawn.canvas });

  return { ms, height: read?.height ?? null, errors: drawn.errors ?? [] };
}

/**
 * Waits `delayMs`, then takes a picture of the window that holds page `id`. Returns the picture's
 * path, or undefined when the window is gone.
 */
export async function captureAfter(
  app: BenchApp,
  id: number,
  name: string,
  delayMs: number,
): Promise<string | undefined> {
  await sleep(delayMs);

  return app.evaluate(
    async ({ BrowserWindow, webContents }, { contents, shot }, main) => {
      const target = webContents.fromId(contents);
      const window = target === undefined ? null : BrowserWindow.fromWebContents(target);

      return window === null ? undefined : (await main.capture(window, shot))?.file;
    },
    { contents: id, shot: name },
  );
}

/**
 * Opens `chat` from the sidebar of page `id`, waits for its transcript to show a row, then waits
 * a further 600 ms for it to settle.
 */
export async function openChat(app: BenchApp, id: number, chat: IdChat): Promise<void> {
  await click(app, id, `[data-chat-id="${chat}"] [data-slot="row-primary"]`);
  await waitFor(async () => {
    const view = await app.inPage<{ transcriptRows: number; word: number }>(
      id,
      "window.__windowBench.view()",
    );

    return view.transcriptRows > 0 ? true : undefined;
  }, "the chat's transcript");
  await sleep(600);
}
