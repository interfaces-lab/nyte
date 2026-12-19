import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { IdChat, IdRun } from "@nyte-ai/sdk/server";
import type { BenchApp } from "./bench-app.ts";
import { FOLDER, settledTurn } from "./bench-server.ts";
import {
  closeWindow,
  drawCanvas,
  openChat,
  readyWindow,
  records,
  setPrefix,
  waitFor,
} from "./bench-driver.ts";
import type { Context } from "./bench-driver.ts";

const execute = promisify(execFile);

const GPU_CATEGORIES: ReadonlySet<string> = new Set([
  "IOSurface",
  "IOAccelerator",
  "Owned physical footprint (unmapped) (graphics)",
]);

/** One process's memory in a {@link MemorySample}. */
export interface ProcessSample {
  readonly pid: number;
  /** What the process is: Browser (main), GPU, a window's renderer by its page, a guest, and so on. */
  readonly role: string;
  /** The median of three footprint reads, or null when `footprint` failed. */
  readonly footprintMB: number | null;
  /**
   * Up to six of the largest dirty footprint categories of 8 MB or more, in MB. The GPU process
   * keeps its graphics categories whatever their size.
   */
  readonly categories: Readonly<Record<string, number>>;
}

/** The app's memory at one point in the session. */
export interface MemorySample {
  /** The point in the session, such as "idle" or "round 2". */
  readonly label: string;
  /** When it was taken, from `Date.now()`. */
  readonly at: number;
  readonly processes: readonly ProcessSample[];
  /** Footprint by kind of process, summed, in MB. */
  readonly totals: Readonly<Record<string, number>>;
  /** CPU by kind of process over a few seconds of doing nothing, as a percentage of one core. */
  readonly idleCpu: Readonly<Record<string, number>>;
  /** What main holds: windows and web contents by type. */
  readonly main: {
    readonly windows: number;
    readonly webContents: Readonly<Record<string, number>>;
    readonly heapMB: number;
  };
  /** The main window's JS heap, in MB. */
  readonly windowHeapMB: number | null;
}

/** Every sample of a {@link memorySession}. */
export interface MemoryReport {
  /** How many rounds the session ran. */
  readonly rounds: number;
  readonly samples: readonly MemorySample[];
}

const mb = (bytes: number): number => Math.round(bytes / 104_857.6) / 10;

interface Footprint {
  readonly total: number | null;
  readonly categories: Record<string, number>;
}

// WARNING: a GPU process's footprint moves by a hundred MB from one read to the next; take the median of three.
async function readMedianFootprint(pid: number): Promise<Footprint> {
  const reads: Footprint[] = [];

  for (let index = 0; index < 3; index += 1) reads.push(await readFootprint(pid));

  return reads.toSorted((a, b) => (a.total ?? 0) - (b.total ?? 0))[1];
}

async function readFootprint(pid: number): Promise<Footprint> {
  try {
    const { stdout } = await execute("footprint", ["-f", "bytes", "-p", String(pid)], {
      maxBuffer: 8 * 1024 * 1024,
    });
    const total = /Footprint: (\d+) B/u.exec(stdout)?.[1];
    const categories: Record<string, number> = {};

    for (const line of stdout.split("\n")) {
      const row = /^\s*(\d+) B\s+\d+ B\s+\d+ B\s+\d+\s+(.+)$/u.exec(line);

      if (row?.[1] !== undefined && row[2] !== undefined && row[2] !== "TOTAL") {
        categories[row[2].trim()] = mb(Number(row[1]));
      }
    }

    return { total: total === undefined ? null : mb(Number(total)), categories };
  } catch {
    return { total: null, categories: {} };
  }
}

function kind(role: string): string {
  if (role.startsWith("window")) return "renderer (windows)";
  if (role.startsWith("guest")) return "renderer (browser guests)";
  if (role.startsWith("offscreen")) return "renderer (offscreen)";

  return role.replace(/ \(.*$/u, "");
}

/** Samples every process of the app, by what it is, with its footprint. `main` is the main window's page. */
export async function sampleMemory(
  app: BenchApp,
  main: number,
  label: string,
): Promise<MemorySample> {
  const seen = await app.evaluate(async ({ app: electronApp, BrowserWindow, webContents }) => {
    const pages = new Map<number, string>();

    for (const contents of webContents.getAllWebContents()) {
      const type = contents.getType();
      const window = BrowserWindow.fromWebContents(contents);
      const url = contents.getURL();
      const page =
        type === "webview"
          ? `guest ${new URL(url || "about:blank").pathname}`
          : type === "offscreen" ||
              (window !== null && !window.isVisible() && url.includes("canvas"))
            ? "offscreen canvas preview"
            : url.includes("code.html")
              ? "window (code)"
              : "window (app)";

      pages.set(contents.getOSProcessId(), page);
    }
    const cpu = (): Record<number, number> =>
      Object.fromEntries(
        electronApp
          .getAppMetrics()
          .map((metric) => [metric.pid, metric.cpu.cumulativeCPUUsage ?? 0]),
      );
    const counts: Record<string, number> = {};

    for (const contents of webContents.getAllWebContents()) {
      counts[contents.getType()] = (counts[contents.getType()] ?? 0) + 1;
    }

    const before = cpu();
    await new Promise((done) => setTimeout(done, 3000));
    const after = cpu();

    return {
      processes: electronApp.getAppMetrics().map((metric) => ({
        pid: metric.pid,
        role: pages.get(metric.pid) ?? metric.type,
        cpu: ((after[metric.pid] ?? 0) - (before[metric.pid] ?? 0)) / 3,
      })),
      windows: BrowserWindow.getAllWindows().length,
      counts,
      heap: process.memoryUsage().heapUsed,
    };
  });
  const processes = await Promise.all(
    seen.processes.map(async ({ pid, role }) => {
      const read = await readMedianFootprint(pid);
      const top = Object.entries(read.categories)
        .filter(([name, size]) => (role === "GPU" && GPU_CATEGORIES.has(name)) || size >= 8)
        .toSorted((a, b) => b[1] - a[1])
        .slice(0, 6);

      return { pid, role, footprintMB: read.total, categories: Object.fromEntries(top) };
    }),
  );
  const totals: Record<string, number> = {};
  const idleCpu: Record<string, number> = {};

  for (const one of processes) {
    const name = kind(one.role);

    totals[name] = Math.round(((totals[name] ?? 0) + (one.footprintMB ?? 0)) * 10) / 10;
  }
  for (const one of seen.processes) {
    const name = kind(one.role);

    idleCpu[name] = Math.round(((idleCpu[name] ?? 0) + one.cpu * 100) * 10) / 10;
  }
  const windowHeap = await app
    .inPage<number | null>(
      main,
      "performance.memory === undefined ? null : performance.memory.usedJSHeapSize",
    )
    .catch(() => null);

  return {
    label,
    at: Date.now(),
    processes,
    totals,
    idleCpu,
    main: { windows: seen.windows, webContents: seen.counts, heapMB: mb(seen.heap) },
    windowHeapMB: windowHeap === null ? null : mb(windowHeap),
  };
}

async function collect(app: BenchApp): Promise<void> {
  await app.evaluate(async ({ webContents }) => {
    globalThis.gc?.();
    await Promise.all(
      webContents
        .getAllWebContents()
        .map((contents) =>
          contents.executeJavaScript("typeof gc === 'function' && gc()").catch(() => undefined),
        ),
    );
  });
  await sleep(2000);
}

const HEAVY_PAGE = `<!doctype html><meta charset="utf-8"><title>Heavy</title>
<style>body{margin:0;background:linear-gradient(135deg,#123,#a54)}canvas{display:block}
.spin{position:fixed;top:20px;left:20px;width:80px;height:80px;background:#fff8;animation:s 1s linear infinite}
@keyframes s{to{transform:rotate(1turn)}}</style>
<div class="spin"></div><canvas width="2400" height="1600"></canvas>
<script>const c=document.querySelector("canvas").getContext("2d");for(let i=0;i<4000;i++){c.fillStyle="hsl("+(i%360)+" 70% 50%)";c.fillRect(Math.random()*2400,Math.random()*1600,60,60)}
const images=[];for(let i=0;i<6;i++){const o=document.createElement("canvas");o.width=1200;o.height=900;o.getContext("2d").fillRect(0,0,1200,900);images.push(o.toDataURL());}
for(const src of images){const img=new Image();img.src=src;img.width=300;document.body.append(img);}</script>`;

async function servePages(): Promise<{ origin: string; close(): Promise<void> }> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(HEAVY_PAGE);
  });

  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  const address = server.address();

  if (address === null || typeof address === "string") {
    throw new Error("The page server has no port");
  }

  return {
    origin: `http://127.0.0.1:${String(address.port)}`,
    close: () => new Promise((closed) => server.close(() => closed())),
  };
}

async function clickText(app: BenchApp, id: number, text: string): Promise<void> {
  const expression = `(() => {
    const found = [...document.querySelectorAll("button, [role=button]")]
      .filter((element) => element.closest("[inert]") === null)
      .findLast((element) => element.textContent?.trim() === ${JSON.stringify(text)});
    if (found === undefined) return false;
    found.click();
    return true;
  })()`;

  await waitFor(async () => ((await app.inPage<boolean>(id, expression)) ? true : undefined), text);
}

async function closeTabs(app: BenchApp, id: number): Promise<number> {
  return app.inPage<number>(
    id,
    `(() => { const tabs = [...document.querySelectorAll('button[aria-label^="Close "][aria-label$=" tab"], button[aria-label="Close workbench"]')]; for (const tab of tabs) tab.click(); return tabs.length; })()`,
  );
}

async function terminal(app: BenchApp, id: number): Promise<void> {
  await clickText(app, id, "Terminal");
  await waitFor(
    async () =>
      (await app.inPage<boolean>(
        id,
        `(() => { const area = document.querySelector('textarea[aria-label="Terminal input"]'); if (!area) return false; area.focus(); return document.activeElement === area; })()`,
      ))
        ? true
        : undefined,
    "the terminal",
  );
  await sleep(800);
  await app.evaluate(({ webContents }, contents) => {
    const target = webContents.fromId(contents);

    void target?.insertText("seq 1 60000");
    target?.sendInputEvent({ type: "keyDown", keyCode: "Return" });
    target?.sendInputEvent({ type: "char", keyCode: "\r" });
    target?.sendInputEvent({ type: "keyUp", keyCode: "Return" });
  }, id);
  await sleep(3000);
}

async function pasteImages(
  app: BenchApp,
  main: number,
  count: number,
  side: number,
): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await app.inPage(
      main,
      `(async () => {
        const canvas = document.createElement("canvas");
        canvas.width = ${String(side)};
        canvas.height = ${String(side)};
        const context = canvas.getContext("2d");
        const pixels = context.createImageData(${String(side)}, ${String(side)});
        for (let at = 0; at < pixels.data.length; at += 65536) crypto.getRandomValues(pixels.data.subarray(at, at + 65536));
        for (let at = 3; at < pixels.data.length; at += 4) pixels.data[at] = 255;
        context.putImageData(pixels, 0, 0);
        const blob = await new Promise((done) => canvas.toBlob(done, "image/png"));
        const data = new DataTransfer();
        data.items.add(new File([blob], "shot.png", { type: "image/png" }));
        const target = document.querySelector('[data-composer-frame] [contenteditable="true"]');
        target.focus();
        target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      })()`,
    );
    await waitFor(
      async () =>
        (await app.inPage<boolean>(
          main,
          `document.querySelector('[aria-label="Remove shot.png"]') !== null`,
        ))
          ? true
          : undefined,
      "the pasted image",
    );
    await app.inPage(main, `document.querySelector('[aria-label="Remove shot.png"]').click()`);
    await sleep(200);
  }
}

async function codeWindows(app: BenchApp, main: number, round: number): Promise<void> {
  for (let index = 0; index < 2; index += 1) {
    const label = `memory-code-${String(round)}-${String(index)}`;

    await setPrefix(app, label);
    await app.inPage(main, `window.nyteCode.open(${JSON.stringify(FOLDER)})`);
    const { record } = await readyWindow(app, label, ["files"]);

    await sleep(500);
    await closeWindow(app, record.id);
  }
  await setPrefix(app, "memory");
}

async function looks(app: BenchApp, main: number): Promise<void> {
  for (const theme of ["dark", "light", "system"]) {
    await app.inPage(main, `window.nyteShell.setTheme(${JSON.stringify(theme)})`);
    await sleep(400);
  }
  for (const zoom of [1.25, 0.9, 1]) {
    await app.inPage(main, `window.nyteShell.setZoom(${String(zoom)})`);
    await sleep(400);
  }
  for (const [width, height] of [
    [1600, 1000],
    [900, 700],
    [1280, 820],
  ]) {
    await app.evaluate(
      ({ BrowserWindow, webContents }, size) => {
        const target = webContents.fromId(size.id);
        const window = target === undefined ? null : BrowserWindow.fromWebContents(target);

        window?.setSize(size.width, size.height);
      },
      { id: main, width, height },
    );
    await sleep(400);
  }
}

async function agentWork(
  context: Context,
  chat: IdChat,
  origin: string,
  round: number,
): Promise<void> {
  const { server } = context;

  await server.engine.turn(chat, `Round ${String(round)}: look at three pages`, async (run) => {
    const id: IdRun = run.id;

    for (let page = 0; page < 3; page += 1) {
      await server.engine.call("browser.act", {
        chat,
        run: id,
        action: "open",
        args: { url: `${origin}/heavy-${String(round)}-${String(page)}` },
      });
    }
    for (let index = 0; index < 3; index += 1) await drawCanvas(server, chat, id);
    for (let index = 0; index < 2; index += 1) {
      await server.engine
        .call("canvas.preview", {
          chat,
          run: id,
          source: `export default function P() { return <div style={{ height: 300 }}>Preview ${String(index)}</div>; }`,
        })
        .catch(() => undefined);
    }
  });
}

/**
 * A long session in one app: switching chats, a terminal printing a lot, an agent opening browser
 * pages and drawing canvases, code windows opened and closed, theme, zoom and size changes. It
 * samples every process's footprint before, after each round, and once everything is closed back
 * to one window.
 */
export async function memorySession(
  context: Context,
  app: BenchApp,
  main: number,
): Promise<MemoryReport> {
  const { server, options } = context;
  const pages = await servePages();
  const samples: MemorySample[] = [];
  const sample = async (label: string): Promise<void> => {
    await collect(app);
    const taken = await sampleMemory(app, main, label);

    console.log(`memory ${label}: ${JSON.stringify(taken.totals)} ${JSON.stringify(taken.main)}`);
    samples.push(taken);
  };

  try {
    const chat: IdChat = `chat_${crypto.randomUUID()}`;

    await server.owner.call("chats.create", { id: chat, folder: FOLDER, title: "Memory session" });
    await server.engine.turn(chat, "Start", settledTurn("memory", 0));
    await openChat(app, main, chat);
    await sample("idle");

    for (let round = 1; round <= options.rounds; round += 1) {
      const step = async (name: string): Promise<void> => {
        if (round === 1) await sample(`round 1: ${name}`);
      };
      const listed = await app.inPage<number>(
        main,
        `document.querySelectorAll('[data-testid="chat-row"] [data-slot="row-primary"]').length`,
      );

      for (let index = 0; index < Math.min(listed, 8); index += 1) {
        await app.inPage(
          main,
          `document.querySelectorAll('[data-testid="chat-row"] [data-slot="row-primary"]')[${String(index)}]?.click()`,
        );
        await sleep(350);
      }
      await openChat(app, main, chat);
      await step("chat switches");
      await pasteImages(app, main, 4, 240);
      await pasteImages(app, main, 4, 900);
      await step("images pasted and taken out");
      await terminal(app, main);
      await closeTabs(app, main);
      await step("a terminal, closed");
      await sleep(500);
      await clickText(app, main, "Browser");
      await sleep(1000);
      await agentWork(context, chat, pages.origin, round);
      await sleep(1000);
      await closeTabs(app, main);
      await step("browser tabs and agent pages and canvases, closed");
      await codeWindows(app, main, round);
      await step("code windows, closed");
      await looks(app, main);
      await step("theme, zoom and size changes");
      if (round > 1) await sample(`round ${String(round)}`);
    }
    await closeTabs(app, main);
    for (const record of await records(app)) {
      if (record.id !== main) await closeWindow(app, record.id).catch(() => undefined);
    }
    await sleep(5000);
    await sample("closed back to one window");
    await sleep(20_000);
    await sample("a while after");
  } finally {
    await pages.close();
  }

  return { rounds: options.rounds, samples };
}
