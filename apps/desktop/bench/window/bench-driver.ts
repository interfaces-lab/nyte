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

export const now = (): number => performance.timeOrigin + performance.now();

export const HIDDEN_MODES = ["visible", "hidden", "minimized", "covered"] as const;

export type HiddenMode = (typeof HIDDEN_MODES)[number];

export const SECTIONS = ["reveal", "splash", "hidden", "memory"] as const;

export type Section = (typeof SECTIONS)[number];

export interface BenchOptions {
  /** Where the report and the pictures go. */
  readonly out: string;
  readonly sections: readonly Section[];
  readonly coldLaunches: number;
  readonly newWindows: number;
  readonly hiddenMs: number;
  readonly modes: readonly HiddenMode[];
  /** Rounds of the long session the memory section runs. */
  readonly rounds: number;
  /** A `vite build` output to serve in place of `out/renderer`, to measure another build. */
  readonly renderer: string | undefined;
  readonly log: (line: string) => void;
}

export interface Context {
  readonly options: BenchOptions;
  readonly server: BenchServer;
  readonly renderer: StaticRenderer;
  readonly userData: string;
  readonly seeded: SeededChats;
}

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

export async function records(app: BenchApp): Promise<WindowRecord[]> {
  return app.evaluate((_electron, _arg, main) => [...main.windows.values()]);
}

export async function setPrefix(app: BenchApp, prefix: string): Promise<void> {
  await app.evaluate((_electron, name, main) => {
    main.prefix = name;
  }, prefix);
}

export async function probe(app: BenchApp, id: number): Promise<ProbeData | undefined> {
  return app
    .inPage<ProbeData | null>(
      id,
      "window.__windowBench === undefined ? null : window.__windowBench.read()",
    )
    .then((read) => read ?? undefined);
}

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

export function shotName(record: WindowRecord): string | undefined {
  const file = record.shots[0]?.file;

  return file === undefined ? undefined : basename(file);
}

export interface ProcessMetric {
  readonly pid: number;
  readonly type: string;
  readonly name: string | undefined;
  readonly cpuSeconds: number | null;
  readonly idleWakeupsPerSecond: number;
  readonly workingSetKB: number;
  readonly peakWorkingSetKB: number;
}

export async function metrics(app: BenchApp): Promise<ProcessMetric[]> {
  return app.evaluate(({ app: electronApp }) =>
    electronApp.getAppMetrics().map((metric) => ({
      pid: metric.pid,
      type: metric.type,
      name: metric.name,
      cpuSeconds: metric.cpu.cumulativeCPUUsage ?? null,
      idleWakeupsPerSecond: metric.cpu.idleWakeupsPerSecond,
      workingSetKB: metric.memory.workingSetSize,
      peakWorkingSetKB: metric.memory.peakWorkingSetSize,
    })),
  );
}

export async function rendererPid(app: BenchApp, id: number): Promise<number> {
  return app.evaluate(
    ({ webContents }, contents) => webContents.fromId(contents)?.getOSProcessId() ?? -1,
    id,
  );
}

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

export interface MemoryRow {
  readonly role: string;
  readonly pid: number;
  readonly workingSetMB: number;
  readonly footprintMB: number | null;
}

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

export interface CanvasDraw {
  readonly ms: number;
  readonly height: number | null;
  readonly errors: readonly string[];
}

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
