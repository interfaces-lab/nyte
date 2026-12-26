// WARNING: not Playwright. Its loader turns off throttling and paint holding, and its focus emulation keeps hidden pages "visible".
import { execFile } from "node:child_process";
import { subscribe } from "node:diagnostics_channel";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  session,
  webContents,
} from "electron";

const shots = process.env["WINDOW_BENCH_SHOTS"];

setFlagsFromString("--expose-gc");
globalThis.gc = runInNewContext("gc");
app.commandLine.appendSwitch("js-flags", "--expose-gc");

if (process.env["WINDOW_BENCH_REDUCED_MOTION"] === "1") {
  app.commandLine.appendSwitch("force-prefers-reduced-motion");
}
const now = () => performance.timeOrigin + performance.now();
const launch = { script: now(), ready: undefined, children: [] };
const electron = { app, BrowserWindow, Menu, nativeImage, nativeTheme, webContents };

if (shots !== undefined) mkdirSync(shots, { recursive: true });

subscribe("child_process", ({ process: child }) => {
  const started = now();

  child.once("spawn", () => {
    const record = { command: child.spawnargs.join(" "), started, ended: undefined };

    launch.children.push(record);
    child.once("exit", () => {
      record.ended = now();
    });
  });
});

const CENTER_DIP = 60;

function measureCenter(image) {
  const { width, height } = image.getSize();
  const bitmap = image.toBitmap();
  const scale = Math.sqrt(bitmap.length / 4 / (width * height));
  const across = Math.round(width * scale);
  const half = Math.round(CENTER_DIP * scale);
  const middleX = Math.round((width * scale) / 2);
  const middleY = Math.round((height * scale) / 2);
  let ink = 0;
  let light = 0;
  let total = 0;

  for (let y = middleY - half; y < middleY + half; y += 1) {
    for (let x = middleX - half; x < middleX + half; x += 1) {
      const at = (y * across + x) * 4;
      const alpha = bitmap[at + 3] / 255;

      total += 1;
      ink += alpha;
      if (alpha > 0) light += ((bitmap[at] + bitmap[at + 1] + bitmap[at + 2]) / 3 / alpha) * alpha;
    }
  }

  return { coverage: ink / total, lightness: ink === 0 ? null : light / ink / 255 };
}

async function capture(window, name) {
  if (shots === undefined || window.isDestroyed()) return undefined;
  const asked = now();
  const image = await window.webContents.capturePage();
  const file = join(shots, `${name}.png`);

  writeFileSync(file, image.toPNG());

  return { name, file, asked, taken: now(), center: measureCenter(image) };
}

function screenshot(window, name) {
  const file = join(shots ?? ".", `${name}.png`);
  const id = window.getMediaSourceId().split(":")[1];

  return new Promise((done) => {
    execFile("screencapture", ["-x", "-o", `-l${id}`, file], (error) =>
      done(error === null ? file : undefined),
    );
  });
}

const main = {
  launch,
  windows: new Map(),
  prefix: process.env["WINDOW_BENCH_PREFIX"] ?? "window",
  reveals: false,
  cover: undefined,
  capture,
  screenshot,
};

function mark(record, name) {
  record.events.push({ name, at: now() });
}

app.on("browser-window-created", (_event, window) => {
  const record = {
    id: window.webContents.id,
    prefix: main.prefix,
    created: now(),
    events: [],
    shots: [],
  };
  let shown = false;

  main.windows.set(record.id, record);

  const shoot = (name) => {
    void capture(window, `${main.prefix}-${name}`).then((shot) => {
      if (shot !== undefined) record.shots.push(shot);
    });
  };

  window.once("ready-to-show", () => mark(record, "ready-to-show"));
  window.webContents.on("did-finish-load", () => mark(record, "did-finish-load"));
  window.on("show", () => {
    mark(record, "show");
    if (!shown) {
      shown = true;
      shoot("show");
    } else if (main.reveals) {
      shoot("reveal");
    }
  });
  window.on("hide", () => mark(record, "hide"));
  window.on("minimize", () => mark(record, "minimize"));
  window.on("restore", () => {
    mark(record, "restore");
    if (main.reveals) shoot("restore");
  });
  window.on("focus", () => mark(record, "focus"));
});

ipcMain.on("nyte-shell:window-ready", (event) => {
  const record = main.windows.get(event.sender.id);

  if (record !== undefined) mark(record, "window-ready");
});

void app.whenReady().then(() => {
  launch.ready = now();
  session.defaultSession.registerPreloadScript({
    type: "frame",
    id: "window-bench-probe",
    filePath: resolve(import.meta.dirname, "probe-preload.cjs"),
  });
});

async function answer(body) {
  try {
    const { source, arg } = JSON.parse(body);
    // oxlint-disable-next-line typescript/no-implied-eval, no-new-func -- the bench sends the function to run here, as Playwright's evaluate does
    const run = new Function(`return (${source});`)();

    return { status: 200, body: { value: (await run(electron, arg, main)) ?? null } };
  } catch (error) {
    return { status: 500, body: { error: error instanceof Error ? error.stack : String(error) } };
  }
}

function serveControl() {
  const token = process.env["WINDOW_BENCH_TOKEN"];

  if (token === undefined || token === "") throw new Error("WINDOW_BENCH_TOKEN is missing");
  const control = createServer((req, res) => {
    if (req.method !== "POST" || req.headers["x-window-bench-token"] !== token) {
      res.writeHead(403).end();

      return;
    }
    const chunks = [];

    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      void answer(Buffer.concat(chunks).toString("utf8")).then(({ status, body }) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      });
    });
  });

  control.listen(0, "127.0.0.1", () => {
    process.stdout.write(`WINDOW_BENCH_CONTROL ${String(control.address().port)}\n`);
  });
}

serveControl();
// WARNING: without this, the app outlives a benchmark that is killed.
process.stdin.on("end", () => app.exit(1)).resume();

await import(resolve(import.meta.dirname, "../../out/main/index.js"));
