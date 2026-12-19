import { execFile, spawn } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { promisify } from "node:util";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { BenchApp } from "./bench-app.ts";
import { launch, readyWindow, records, waitFor } from "./bench-driver.ts";
import { scratchFolder } from "./bench-server.ts";
import type { Context } from "./bench-driver.ts";
import { frontSocket } from "./front-socket.ts";
import { summarize } from "./reveal-bench.ts";
import type { RevealRun, RevealSummary } from "./reveal-bench.ts";
import { spread } from "./window-report.ts";
import type { Part, Spread, WindowShot } from "./window-report.ts";

const THEMES = ["light", "dark"] as const;

type Theme = (typeof THEMES)[number];

const SLOW_SERVER_MS = 700;

const DOWN_MS = 2500;

const SAMPLE_EVERY_MS = 50;

const MARK_IN_MS = 300;

const NEEDS: readonly Part[] = ["sidebar", "transcript"];

const RECORD_S = 6;

const execute = promisify(execFile);

/** A recording of a cold start, read for stalls: stretches where the screen didn't change while the mark was up. */
export interface Recording {
  /** The screen recording's path. */
  readonly movie: string;
  /** Frames from the recording, a tenth of a second apart, side by side. */
  readonly strip: string | undefined;
  /** The longest time no new frame came while the mark was on screen, and where, from the recording's start. */
  readonly longestStillMs: number | null;
  readonly stillAt: number | null;
  /** Frames recorded while the mark was on screen, against the 60 a second a smooth breath draws. */
  readonly frames: number;
  readonly seconds: number;
}

/** How the splash looked in one theme. */
export interface SplashLook {
  readonly theme: Theme;
  /** The recording of the first start with the server down, when one was made. */
  readonly recording: Recording | undefined;
  /** How light the mark drew, 0 to 1, in the captures taken as the splash showed. */
  readonly markLightness: Spread;
  /** Pictures of the window as the screen showed it, its material included. */
  readonly screenshots: readonly string[];
}

/** How steady the local proxy's starting page stayed while the server was down. */
export interface StartingPage {
  /** Captures taken while the server was down and the starting page refreshed. */
  readonly sampled: number;
  /** Of those, how many had no mark in the middle: a blink. */
  readonly blank: number;
  /** How much of the middle each capture had drawn, 0 to 1. */
  readonly coverage: Spread;
}

/** What {@link splashRuns} measured. */
export interface SplashReport {
  /** Reveals against a server that answers late. */
  readonly slow: RevealSummary;
  /** Reveals that started while the server was down. */
  readonly starting: RevealSummary;
  readonly startingPage: StartingPage;
  /** One per theme. */
  readonly looks: readonly SplashLook[];
}

async function windowShown(app: BenchApp, prefix: string): Promise<number> {
  return waitFor(
    async () =>
      (await records(app)).find(
        (record) =>
          record.prefix === prefix && record.events.some((event) => event.name === "show"),
      )?.id,
    `the ${prefix} window to show`,
  );
}

async function screenshot(app: BenchApp, id: number, name: string): Promise<string | undefined> {
  const file = await app.evaluate(
    async ({ BrowserWindow, webContents }, input, main) => {
      const target = webContents.fromId(input.id);
      const window = target === undefined ? null : BrowserWindow.fromWebContents(target);

      return window === null ? undefined : main.screenshot(window, input.name);
    },
    { id, name },
  );

  return file === undefined ? undefined : basename(file);
}

async function capture(app: BenchApp, id: number, name: string): Promise<WindowShot | undefined> {
  return app.evaluate(
    async ({ BrowserWindow, webContents }, input, main) => {
      const target = webContents.fromId(input.id);
      const window = target === undefined ? null : BrowserWindow.fromWebContents(target);

      return window === null ? undefined : main.capture(window, input.name);
    },
    { id, name },
  );
}

async function startRecording(
  app: BenchApp,
  id: number,
  movie: string,
): Promise<{ readonly done: Promise<void> }> {
  const bounds = await app.evaluate(({ BrowserWindow, webContents }, contents) => {
    const target = webContents.fromId(contents);

    return target === undefined ? undefined : BrowserWindow.fromWebContents(target)?.getBounds();
  }, id);

  if (bounds === undefined || bounds === null) throw new Error("The window to record is gone");
  await rm(movie, { force: true });
  const recorder = spawn("screencapture", [
    "-v",
    `-V${String(RECORD_S)}`,
    "-x",
    `-R${String(bounds.x)},${String(bounds.y)},${String(bounds.width)},${String(bounds.height)}`,
    movie,
  ]);

  return { done: new Promise<void>((done) => recorder.once("exit", () => done())) };
}

async function readRecording(movie: string, strip: string): Promise<Recording> {
  const stats = `${movie}.y.txt`;

  try {
    await execute("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-i",
      movie,
      "-vf",
      `crop=iw*0.1:ih*0.16:iw*0.45:ih*0.42,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=${stats}`,
      "-f",
      "null",
      "-",
    ]);
    await execute("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-i",
      movie,
      "-vf",
      "fps=10,crop=iw*0.3:ih*0.36:iw*0.35:ih*0.32,scale=180:-1,tile=30x2",
      "-frames:v",
      "1",
      strip,
    ]);
  } catch {
    return {
      movie: basename(movie),
      strip: undefined,
      longestStillMs: null,
      stillAt: null,
      frames: 0,
      seconds: 0,
    };
  }
  const lines = (await readFile(stats, "utf8")).split("\n");
  const frames: { at: number; y: number }[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const at = /pts_time:([\d.]+)/u.exec(lines[index] ?? "")?.[1];
    const y = /YAVG=([\d.]+)/u.exec(lines[index + 1] ?? "")?.[1];

    if (at !== undefined && y !== undefined) frames.push({ at: Number(at), y: Number(y) });
  }
  await rm(stats, { force: true });
  const ground = frames[0]?.y ?? 0;
  const first = frames.findIndex((frame) => Math.abs(frame.y - ground) > 2);
  const last = frames.findLastIndex((frame) => Math.abs(frame.y - ground) > 2);
  const up = first === -1 ? [] : frames.slice(first, last + 1);
  let longest = 0;
  let stillAt: number | null = null;

  for (let index = 1; index < up.length; index += 1) {
    const gap = (up[index]?.at ?? 0) - (up[index - 1]?.at ?? 0);

    if (gap > longest) {
      longest = gap;
      stillAt = up[index - 1]?.at ?? null;
    }
  }

  return {
    movie: basename(movie),
    strip: basename(strip),
    longestStillMs: up.length < 2 ? null : Math.round(longest * 1000),
    stillAt: stillAt === null ? null : Math.round(stillAt * 100) / 100,
    frames: up.length,
    seconds: up.length < 2 ? 0 : Math.round(((up.at(-1)?.at ?? 0) - (up[0]?.at ?? 0)) * 100) / 100,
  };
}

async function themedUserData(context: Context, theme: Theme): Promise<string> {
  const userData = await scratchFolder(`${theme}-`);
  const app = await launch(context, `${theme}-setup`, { userData });

  try {
    const { record } = await readyWindow(app, `${theme}-setup`, ["sidebar"]);

    await app.inPage(
      record.id,
      `localStorage.setItem("nyte:appearance:v1", JSON.stringify({ theme: ${JSON.stringify(theme)} })), location.reload()`,
    );
    await waitFor(async () => {
      const kept = await readFile(join(userData, "theme"), "utf8").catch(() => "");

      return kept === theme ? true : undefined;
    }, `the ${theme} theme to be kept`);
  } finally {
    await app.close();
  }

  return userData;
}

async function slowStart(
  context: Context,
  userData: string,
  label: string,
): Promise<{
  run: RevealRun;
  shots: readonly (string | undefined)[];
  lightness: number | null | undefined;
}> {
  const front = await frontSocket(
    await scratchFolder("front-"),
    join(context.server.home, "server", "nyte.sock"),
    context.renderer.root,
    SLOW_SERVER_MS,
  );

  await front.listen();
  const app = await launch(context, label, { home: front.home, userData, fromSocket: true });

  try {
    const id = await windowShown(app, label);

    await sleep(MARK_IN_MS);
    const mark = await capture(app, id, `${label}-mark`);
    const splash = await screenshot(app, id, `${label}-splash`);
    const { record, timing } = await readyWindow(app, label, NEEDS);

    await sleep(600);
    const after = await screenshot(app, id, `${label}-app`);

    return {
      run: { label, timing, shot: basename(record.shots[0]?.file ?? ""), events: record.events },
      shots: [splash, after],
      lightness: mark?.center.lightness,
    };
  } finally {
    await app.close();
    await front.close();
  }
}

async function downStart(
  context: Context,
  userData: string,
  label: string,
  recorded: boolean,
): Promise<{
  run: RevealRun;
  shots: readonly (string | undefined)[];
  centers: number[];
  recording: Recording | undefined;
}> {
  const front = await frontSocket(
    await scratchFolder("front-"),
    join(context.server.home, "server", "nyte.sock"),
    context.renderer.root,
    0,
  );
  const app = await launch(context, label, { home: front.home, userData, fromSocket: true });
  const movie = join(context.options.out, `${label}.mov`);

  try {
    const recording = recorded
      ? await startRecording(
          app,
          await waitFor(
            async () => (await records(app)).find((record) => record.prefix === label)?.id,
            `the ${label} window`,
          ),
          movie,
        )
      : undefined;
    const id = await windowShown(app, label);
    const page = await screenshot(app, id, `${label}-starting`);
    const centers: number[] = [];
    const until = Date.now() + DOWN_MS;

    while (Date.now() < until) {
      const shot = await capture(app, id, `${label}-starting-sample`);

      if (shot !== undefined) centers.push(shot.center.coverage);
      await sleep(SAMPLE_EVERY_MS);
    }
    await front.listen();
    const { record, timing } = await readyWindow(app, label, NEEDS);

    await sleep(600);
    const after = await screenshot(app, id, `${label}-app`);

    await recording?.done;

    return {
      run: { label, timing, shot: basename(record.shots[0]?.file ?? ""), events: record.events },
      shots: [page, after],
      centers,
      recording:
        recording === undefined
          ? undefined
          : await readRecording(movie, join(context.options.out, `${label}-strip.png`)),
    };
  } finally {
    await app.close();
    await front.close();
  }
}

/**
 * Cold starts where the splash has to show: a server that answers late, and one that isn't up
 * yet, so the window opens on the local proxy's starting page and then the app. Each runs with
 * the owner's theme forced light and forced dark.
 */
export async function splashRuns(context: Context): Promise<SplashReport> {
  const slow: RevealRun[] = [];
  const starting: RevealRun[] = [];
  const centers: number[] = [];
  const looks: SplashLook[] = [];

  for (const theme of THEMES) {
    const userData = await themedUserData(context, theme);
    const screenshots: (string | undefined)[] = [];
    const lightness: number[] = [];
    let recording: Recording | undefined;

    try {
      for (let index = 0; index < 3; index += 1) {
        const label = `${theme}-slow-${String(index + 1)}`;
        const { run, shots, lightness: mark } = await slowStart(context, userData, label);

        slow.push(run);
        screenshots.push(...shots);
        if (typeof mark === "number") lightness.push(mark);
        console.log(`${label}: ${JSON.stringify(run.timing)}`);
      }
      for (let index = 0; index < 2; index += 1) {
        const label = `${theme}-down-${String(index + 1)}`;
        const started = await downStart(context, userData, label, index === 0);

        recording ??= started.recording;
        starting.push(started.run);
        screenshots.push(...started.shots);
        centers.push(...started.centers);
        console.log(`${label}: ${JSON.stringify(started.run.timing)}`);
      }
    } finally {
      await rm(userData, { recursive: true, force: true });
    }
    looks.push({
      theme,
      recording,
      markLightness: spread(lightness),
      screenshots: screenshots.filter((shot): shot is string => shot !== undefined),
    });
  }

  return {
    slow: summarize(NEEDS, slow),
    starting: summarize(NEEDS, starting),
    startingPage: {
      sampled: centers.length,
      blank: centers.filter((coverage) => coverage < 0.01).length,
      coverage: spread(centers),
    },
    looks,
  };
}
