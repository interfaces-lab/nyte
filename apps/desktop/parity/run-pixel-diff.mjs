#!/usr/bin/env node
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "@playwright/test";
import playwrightPackage from "@playwright/test/package.json" with { type: "json" };

const PARITY_DIR = fileURLToPath(new URL(".", import.meta.url));
const APP_DIR = resolve(PARITY_DIR, "..");
const PAPER_DIR = resolve(PARITY_DIR, "paper");
const VIEWPORT = { width: 1280, height: 820 };
const ORIGIN = "http://parity.test";

const ALL_MODES = ["light", "dark"];
const BROWSERS = ["linux", "local"];

const LINUX_CHROMIUM_ARGS = [
  "--font-render-hinting=slight",
  "--disable-lcd-text",
  "--force-color-profile=display-p3-d65",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
  "--disable-gpu-rasterization",
  "--enable-blink-features=PreferNonCompositedScrolling",
];

// WARNING: ARM Skia rounds antialiased text edges differently from Paper's x86 export server.
const PLATFORM = "linux/amd64";

const run = promisify(execFile);

const MIME_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".woff2", "font/woff2"],
  [".woff", "font/woff"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".json", "application/json; charset=utf-8"],
]);

function parseArgs(argv) {
  let outDir = resolve(PARITY_DIR, "out");
  let scenarioFilter = null;
  let modeFilter = null;
  let browserKind = "linux";

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out" && argv[i + 1]) outDir = resolve(argv[++i]);
    else if (arg === "--browser" && argv[i + 1]) {
      browserKind = argv[++i];
      if (!BROWSERS.includes(browserKind)) {
        throw new Error(`--browser must be one of ${BROWSERS.join(", ")}, got ${browserKind}`);
      }
    } else if (arg === "--scenario" && argv[i + 1]) {
      scenarioFilter = new Set(argv[++i].split(",").map((s) => s.trim()));
    } else if (arg === "--mode" && argv[i + 1]) {
      modeFilter = new Set(argv[++i].split(",").map((s) => s.trim()));
    }
  }

  return { outDir, scenarioFilter, modeFilter, browserKind };
}

async function paperScenarios() {
  const ids = new Set();
  for (const name of await readdir(PAPER_DIR)) {
    const match = /^(.+)-(light|dark)\.png$/u.exec(name);
    if (match !== null) ids.add(match[1]);
  }
  return [...ids].toSorted((a, b) => a.localeCompare(b));
}

function runViteBuild(configRelPath, outDir) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(
      "pnpm",
      ["exec", "vite", "build", "--config", configRelPath, "--outDir", outDir],
      {
        cwd: APP_DIR,
        stdio: "inherit",
      },
    );

    child.on("error", rejectPromise);
    child.on("exit", (code) => {
      if (code === 0) {
        resolvePromise();
      } else {
        rejectPromise(
          new Error(`vite build (${configRelPath}) failed with exit code ${String(code)}`),
        );
      }
    });
  });
}

async function serveBuild(context, rootDir) {
  await context.route(`${ORIGIN}/**`, async (route) => {
    const pathname = decodeURIComponent(new URL(route.request().url()).pathname);
    const target = resolve(rootDir, normalize(pathname.replace(/^\/+/u, "") || "ported.html"));
    const body = target.startsWith(rootDir) ? await readFile(target).catch(() => null) : null;
    if (body === null) {
      await route.fulfill({ status: 404, body: "Not Found" });
      return;
    }
    await route.fulfill({
      status: 200,
      body,
      headers: { "Content-Type": MIME_TYPES.get(extname(target)) ?? "application/octet-stream" },
    });
  });
}

async function ensureLinuxImage(version) {
  const dockerfile = [
    `FROM mcr.microsoft.com/playwright:v${version}-noble`,
    "RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core && rm -rf /var/lib/apt/lists/*",
    "WORKDIR /parity",
    `RUN npm install --no-save --no-audit --no-fund playwright-core@${version}`,
    "",
  ].join("\n");
  const digest = createHash("sha256").update(PLATFORM).update(dockerfile).digest("hex");
  const tag = `nyte-parity-chromium:${version}-${digest.slice(0, 12)}`;
  const exists = await run("docker", ["image", "inspect", tag]).then(
    () => true,
    () => false,
  );
  if (exists) return tag;

  console.log(`Building ${tag}…`);
  await new Promise((resolveBuild, rejectBuild) => {
    const child = spawn("docker", ["build", "--quiet", "--platform", PLATFORM, "--tag", tag, "-"], {
      stdio: ["pipe", "inherit", "inherit"],
    });
    child.on("error", rejectBuild);
    child.on("exit", (code) => {
      if (code === 0) {
        resolveBuild();
      } else {
        rejectBuild(new Error(`docker build ${tag} failed with exit code ${String(code)}`));
      }
    });
    child.stdin.end(dockerfile);
  });
  return tag;
}

const LAUNCH_SERVER_SCRIPT = `
import { chromium } from "playwright-core";
const server = await chromium.launchServer({
  host: "0.0.0.0",
  port: 3000,
  wsPath: "/playwright",
  args: JSON.parse(process.env.CHROMIUM_ARGS),
});
console.log("listening", server.wsEndpoint());
`;

async function launchLinuxBrowser() {
  try {
    await run("docker", ["info", "--format", "{{.ServerVersion}}"]);
  } catch {
    throw new Error(
      "Docker is not running. Start it, or pass --browser local (text will not match Paper on macOS).",
    );
  }

  const image = await ensureLinuxImage(playwrightPackage.version);
  const name = `nyte-parity-${String(process.pid)}-${Date.now().toString(36)}`;
  await run("docker", [
    "run",
    "--detach",
    "--rm",
    "--platform",
    PLATFORM,
    "--init",
    "--ipc=host",
    "--name",
    name,
    "--publish",
    "127.0.0.1::3000",
    "--env",
    `CHROMIUM_ARGS=${JSON.stringify(LINUX_CHROMIUM_ARGS)}`,
    image,
    "node",
    "--input-type=module",
    "--eval",
    LAUNCH_SERVER_SCRIPT,
  ]);

  const stop = () => run("docker", ["rm", "--force", name]).catch(() => undefined);
  const onSignal = () => {
    void stop().finally(() => process.exit(130));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  try {
    const deadline = Date.now() + 60_000;
    for (;;) {
      const { stdout } = await run("docker", ["logs", name]);
      if (stdout.includes("listening")) break;
      if (Date.now() > deadline) throw new Error(`Chromium in ${name} did not start:\n${stdout}`);
      await new Promise((r) => setTimeout(r, 250));
    }
    const { stdout: portLine } = await run("docker", ["port", name, "3000/tcp"]);
    const hostPort = portLine.trim().split("\n")[0];
    const browser = await chromium.connect(`ws://${hostPort}/playwright`);
    return {
      browser,
      close: async () => {
        await browser.close().catch(() => undefined);
        await stop();
        process.off("SIGINT", onSignal);
        process.off("SIGTERM", onSignal);
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

async function launchBrowser(browserKind) {
  if (browserKind === "linux") return launchLinuxBrowser();
  const browser = await chromium.launch({ headless: true });
  return { browser, close: () => browser.close() };
}

async function captureScenario(browser, distDir, scenario, mode, outPath) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    colorScheme: mode,
    reducedMotion: "reduce",
  });
  await serveBuild(context, distDir);

  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];

  page.on("pageerror", (error) => pageErrors.push(error.message || String(error)));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  const url = `${ORIGIN}/ported.html?scenario=${encodeURIComponent(scenario)}&mode=${encodeURIComponent(mode)}`;

  try {
    await page.goto(url, { waitUntil: "networkidle" });
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (let i = 0; i < 4; i += 1) {
        await new Promise((r) => requestAnimationFrame(r));
      }
      await new Promise((r) => setTimeout(r, 80));
      await new Promise((r) => requestAnimationFrame(r));
    });

    const buffer = await page.screenshot({ path: outPath, type: "png", animations: "disabled" });
    return { buffer, pageErrors, consoleErrors };
  } finally {
    await context.close();
  }
}

async function diffPngBuffers(diffPage, refBuf, portBuf, diffOutPath) {
  const refB64 = refBuf.toString("base64");
  const portB64 = portBuf.toString("base64");

  const result = await diffPage.evaluate(
    async ({ refB64: aB64, portB64: bB64 }) => {
      function loadImg(b64) {
        return new Promise((resolveImg, rejectImg) => {
          const img = new Image();
          img.addEventListener("load", () => resolveImg(img));
          img.addEventListener("error", (err) => rejectImg(err));
          img.src = `data:image/png;base64,${b64}`;
        });
      }

      const [imgA, imgB] = await Promise.all([loadImg(aB64), loadImg(bB64)]);
      const width = Math.max(imgA.width, imgB.width);
      const height = Math.max(imgA.height, imgB.height);
      const totalPixels = width * height;

      const canvasA = document.createElement("canvas");
      const canvasB = document.createElement("canvas");
      const canvasDiff = document.createElement("canvas");
      canvasA.width = canvasB.width = canvasDiff.width = width;
      canvasA.height = canvasB.height = canvasDiff.height = height;

      const ctxA = canvasA.getContext("2d");
      const ctxB = canvasB.getContext("2d");
      const ctxDiff = canvasDiff.getContext("2d");

      ctxA.drawImage(imgA, 0, 0);
      ctxB.drawImage(imgB, 0, 0);

      const dataA = ctxA.getImageData(0, 0, width, height).data;
      const dataB = ctxB.getImageData(0, 0, width, height).data;
      const out = ctxDiff.createImageData(width, height);
      const dst = out.data;

      let exactDiffPixels = 0;
      let perceptualDiffPixels = 0;

      for (let i = 0; i < dataA.length; i += 4) {
        const dr = Math.abs(dataA[i] - dataB[i]);
        const dg = Math.abs(dataA[i + 1] - dataB[i + 1]);
        const db = Math.abs(dataA[i + 2] - dataB[i + 2]);
        const da = Math.abs(dataA[i + 3] - dataB[i + 3]);
        const maxDelta = Math.max(dr, dg, db, da);

        if (maxDelta > 0) {
          exactDiffPixels += 1;
          if (maxDelta > 4) {
            perceptualDiffPixels += 1;
            dst[i] = 255;
            dst[i + 1] = 31;
            dst[i + 2] = 122;
          } else {
            dst[i] = 245;
            dst[i + 1] = 158;
            dst[i + 2] = 11;
          }
        } else {
          const luma = Math.round(dataA[i] * 0.299 + dataA[i + 1] * 0.587 + dataA[i + 2] * 0.114);
          const dimmed = Math.round(luma * 0.32);
          dst[i] = dimmed;
          dst[i + 1] = dimmed;
          dst[i + 2] = dimmed;
        }
        dst[i + 3] = 255;
      }

      ctxDiff.putImageData(out, 0, 0);
      const diffDataUrl = canvasDiff.toDataURL("image/png");
      const diffBase64 = diffDataUrl.slice("data:image/png;base64,".length);

      return {
        width,
        height,
        totalPixels,
        exactDiffPixels,
        perceptualDiffPixels,
        exactDiffPct: Number(((exactDiffPixels / totalPixels) * 100).toFixed(4)),
        perceptualDiffPct: Number(((perceptualDiffPixels / totalPixels) * 100).toFixed(4)),
        diffBase64,
      };
    },
    { refB64, portB64 },
  );

  await writeFile(diffOutPath, Buffer.from(result.diffBase64, "base64"));

  return {
    width: result.width,
    height: result.height,
    totalPixels: result.totalPixels,
    exactDiffPixels: result.exactDiffPixels,
    perceptualDiffPixels: result.perceptualDiffPixels,
    exactDiffPct: result.exactDiffPct,
    perceptualDiffPct: result.perceptualDiffPct,
  };
}

function formatMarkdownTable(rows) {
  const lines = [
    "| Scenario | Mode | Exact Diff (Δ>0) | Perceptual Diff (Δ>4) | Errors |",
    "| --- | --- | ---: | ---: | ---: |",
  ];

  for (const row of rows) {
    const errs = row.portPageErrors.length + row.portConsoleErrors.length;
    lines.push(
      `| \`${row.scenario}\` | ${row.mode} | ${row.diff.exactDiffPct.toFixed(3)}% | ${row.diff.perceptualDiffPct.toFixed(3)}% | ${errs} |`,
    );
  }

  return lines.join("\n");
}

async function main() {
  const { outDir, scenarioFilter, modeFilter, browserKind } = parseArgs(process.argv.slice(2));
  const selectedScenarios = (await paperScenarios()).filter(
    (id) => scenarioFilter === null || scenarioFilter.has(id),
  );
  const selectedModes = ALL_MODES.filter((m) => modeFilter === null || modeFilter.has(m));

  await mkdir(outDir, { recursive: true });
  const distDir = await mkdtemp(join(tmpdir(), "nyte-parity-"));

  try {
    await runViteBuild("parity/vite.ported.config.ts", distDir);
    await captureAll(distDir, outDir, selectedScenarios, selectedModes, browserKind);
  } finally {
    await rm(distDir, { recursive: true, force: true });
  }
}

async function captureAll(distDir, outDir, selectedScenarios, selectedModes, browserKind) {
  const captureBrowser = await launchBrowser(browserKind);
  const browser = captureBrowser.browser;

  try {
    const diffContext = await browser.newContext();
    const diffPage = await diffContext.newPage();
    const results = [];

    for (const scenario of selectedScenarios) {
      for (const mode of selectedModes) {
        const refPath = join(PAPER_DIR, `${scenario}-${mode}.png`);
        const refBuffer = await readFile(refPath);
        const portPath = join(outDir, `${scenario}-${mode}-ported.png`);
        const diffPath = join(outDir, `${scenario}-${mode}-diff.png`);
        const portCapture = await captureScenario(browser, distDir, scenario, mode, portPath);
        const diff = await diffPngBuffers(diffPage, refBuffer, portCapture.buffer, diffPath);

        results.push({
          scenario,
          mode,
          refImage: refPath,
          portImage: portPath,
          diffImage: diffPath,
          portPageErrors: portCapture.pageErrors,
          portConsoleErrors: portCapture.consoleErrors,
          diff,
        });
      }
    }

    await diffContext.close();

    const reportPath = join(outDir, "report.json");
    await writeFile(
      reportPath,
      `${JSON.stringify({ generatedAt: new Date().toISOString(), browser: browserKind, results }, null, 2)}\n`,
      "utf8",
    );

    console.log(`\n${formatMarkdownTable(results)}\n`);
    console.log(`Report written to: ${reportPath}`);

    for (const row of results) {
      for (const err of row.portPageErrors) {
        console.error(`[${row.scenario} ${row.mode} pageerror] ${err}`);
      }
      for (const err of row.portConsoleErrors) {
        console.error(`[${row.scenario} ${row.mode} console.error] ${err}`);
      }
      if (row.portPageErrors.length + row.portConsoleErrors.length > 0) process.exitCode = 1;
    }
  } finally {
    await captureBrowser.close();
  }
}

await main();
