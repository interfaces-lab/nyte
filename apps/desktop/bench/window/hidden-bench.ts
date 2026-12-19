import { basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { IdChat } from "@nyte-ai/sdk/server";
import type { BenchApp } from "./bench-app.ts";
import { FOLDER, settledTurn, stream } from "./bench-server.ts";
import {
  captureAfter,
  drawCanvas,
  metrics,
  now,
  openChat,
  probe,
  rendererPid,
} from "./bench-driver.ts";
import type { CanvasDraw, Context, HiddenMode, ProcessMetric } from "./bench-driver.ts";
import { revealFrames, streamLag } from "./window-report.ts";
import type { ProbeData, RevealFrames, Spread } from "./window-report.ts";

/** What streaming a reply into a window out of sight cost, and how the window looked when it came back. */
export interface HiddenRun {
  readonly mode: HiddenMode;
  /** Whether Electron's background throttling was on for the window. */
  readonly throttling: boolean;
  /** CPU used over the hidden stretch, as a percentage of one core. */
  readonly cpuPercent: {
    readonly renderer: number;
    readonly gpu: number;
    readonly browser: number;
  };
  /** The visibility changes the page saw from the hide on. */
  readonly visibility: ProbeData["visibility"];
  /** How long words took to reach the page in the 1.5 s before the hide. */
  readonly lagVisibleMs: Spread;
  /** How long words took to reach the page while the window was out of sight. */
  readonly lagHiddenMs: Spread;
  readonly reveal: RevealFrames;
  /** Drawing a canvas while the window was on screen. */
  readonly canvasVisible: CanvasDraw;
  /** Drawing a canvas while the window was out of sight. */
  readonly canvasHidden: CanvasDraw;
  /** Pictures from the reveal on, in the report's folder. */
  readonly shots: readonly string[];
}

async function hide(app: BenchApp, id: number, mode: HiddenMode): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow, webContents }, { contents, how }, main) => {
      const target = webContents.fromId(contents);
      const window = target === undefined ? null : BrowserWindow.fromWebContents(target);

      if (window === null) throw new Error("The main window is gone");
      if (how === "hidden") window.hide();
      if (how === "minimized") window.minimize();
      if (how === "covered") {
        const cover = new BrowserWindow({
          ...window.getBounds(),
          show: true,
          title: "Bench cover",
          backgroundColor: "#202020",
        });

        main.cover = cover;
        cover.focus();
      }
    },
    { contents: id, how: mode },
  );
}

async function reveal(app: BenchApp, id: number, mode: HiddenMode): Promise<number> {
  return app.evaluate(
    ({ BrowserWindow, webContents }, { contents, how }, main) => {
      const target = webContents.fromId(contents);
      const window = target === undefined ? null : BrowserWindow.fromWebContents(target);

      if (window === null || target === undefined) throw new Error("The main window is gone");
      main.reveals = true;
      const at = performance.timeOrigin + performance.now();

      if (how === "hidden") window.show();
      if (how === "minimized") window.restore();
      if (how === "covered") {
        main.cover?.destroy();
        main.cover = undefined;
      }
      window.focus();
      void target.executeJavaScript("window.__windowBench.sampleFrames('reveal', 12)");

      return at;
    },
    { contents: id, how: mode },
  );
}

async function setThrottling(app: BenchApp, id: number, on: boolean): Promise<void> {
  await app.evaluate(
    ({ webContents }, { contents, throttle }) => {
      webContents.fromId(contents)?.setBackgroundThrottling(throttle);
    },
    { contents: id, throttle: on },
  );
}

function cpuPercent(
  before: readonly ProcessMetric[],
  after: readonly ProcessMetric[],
  seconds: number,
  pick: (row: ProcessMetric) => boolean,
): number {
  const total = (rows: readonly ProcessMetric[]): number =>
    rows.filter(pick).reduce((sum, row) => sum + (row.cpuSeconds ?? 0), 0);

  return Math.round(((total(after) - total(before)) / seconds) * 1000) / 10;
}

/**
 * Opens a new chat in window `id`, streams a reply into it, puts the window out of sight in `mode`
 * for `hiddenMs`, then brings it back and takes pictures. Background throttling is set to
 * `throttling` for the run and turned back on after it.
 */
export async function hiddenRun(
  context: Context,
  app: BenchApp,
  id: number,
  mode: HiddenMode,
  throttling: boolean,
): Promise<HiddenRun> {
  const { server } = context;
  const label = `${mode}-${throttling ? "throttled" : "unthrottled"}`;
  const chat: IdChat = `chat_${crypto.randomUUID()}`;

  await server.owner.call("chats.create", { id: chat, folder: FOLDER, title: `Stream ${label}` });
  for (let turn = 0; turn < 3; turn += 1) {
    await server.engine.turn(chat, `Question ${String(turn)}`, settledTurn(label, turn));
  }
  await openChat(app, id, chat);
  await setThrottling(app, id, throttling);

  const streamedFrom = now();
  const streamed = stream(server, chat, { everyMs: 50, wordsPerChunk: 4 });
  const run = await streamed.run;

  await sleep(1000);
  const canvasVisible = await drawCanvas(server, chat, run);

  await sleep(1000);
  const hideAt = now();

  await hide(app, id, mode);
  await sleep(500);
  const pid = await rendererPid(app, id);
  const before = await metrics(app);
  const measuredFrom = now();

  await sleep(1000);
  const canvasHidden = await drawCanvas(server, chat, run);

  await sleep(Math.max(0, context.options.hiddenMs - (now() - hideAt)));
  const after = await metrics(app);
  const seconds = (now() - measuredFrom) / 1000;
  const revealAt = await reveal(app, id, mode);
  const shots = await Promise.all([
    captureAfter(app, id, `${label}-reveal-000ms`, 0),
    captureAfter(app, id, `${label}-reveal-150ms`, 150),
    captureAfter(app, id, `${label}-reveal-600ms`, 600),
  ]);

  await sleep(2000);
  streamed.stop();
  await streamed.finished;
  const read = await probe(app, id);

  await setThrottling(app, id, true);
  await app.evaluate((_electron, _arg, main) => {
    main.reveals = false;
  });
  if (read === undefined) throw new Error("The main window's probe is gone");
  const words = read.words.filter((seen) => seen.at >= streamedFrom);
  const sample =
    read.reveals.findLast((one) => one.label === "visible" && one.asked >= revealAt - 50) ??
    read.reveals.findLast((one) => one.label === "reveal");

  return {
    mode,
    throttling,
    cpuPercent: {
      renderer: cpuPercent(before, after, seconds, (row) => row.pid === pid),
      gpu: cpuPercent(before, after, seconds, (row) => row.type === "GPU"),
      browser: cpuPercent(before, after, seconds, (row) => row.type === "Browser"),
    },
    visibility: read.visibility.filter((entry) => entry.at >= hideAt - 50),
    lagVisibleMs: streamLag(streamed.sent, words, hideAt - 1500, hideAt, revealAt),
    lagHiddenMs: streamLag(streamed.sent, words, hideAt + 500, revealAt, now()),
    reveal: revealFrames(sample, streamed.sent, revealAt),
    canvasVisible,
    canvasHidden,
    shots: shots.flatMap((shot) => (shot === undefined ? [] : [basename(shot)])),
  };
}

/**
 * Runs {@link hiddenRun} for each mode in the options, with throttling on and off. The visible
 * mode runs with throttling on only, since throttling doesn't apply to a window on screen.
 */
export async function hiddenRuns(
  context: Context,
  app: BenchApp,
  id: number,
): Promise<HiddenRun[]> {
  const runs: HiddenRun[] = [];

  for (const mode of context.options.modes) {
    for (const throttling of mode === "visible" ? [true] : [true, false]) {
      const run = await hiddenRun(context, app, id, mode, throttling);

      console.log(`${mode} ${throttling ? "throttled" : "unthrottled"}: ${JSON.stringify(run)}`);
      runs.push(run);
    }
  }

  return runs;
}
