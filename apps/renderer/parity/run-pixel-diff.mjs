#!/usr/bin/env node
/**
 * Zero-dependency Playwright + <canvas> pixel-diff runner for Nyte Desktop UI parity.
 *
 * Usage:
 *   node apps/renderer/parity/run-pixel-diff.mjs
 *   node apps/renderer/parity/run-pixel-diff.mjs --reference-only
 *   node apps/renderer/parity/run-pixel-diff.mjs --skip-build --scenario sidebar,transcript --mode dark
 */

import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const PARITY_DIR = fileURLToPath(new URL(".", import.meta.url));
const RENDERER_DIR = resolve(PARITY_DIR, "..");
const DIST_REFERENCE = resolve(PARITY_DIR, "dist-reference");
const DIST_PORTED = resolve(PARITY_DIR, "dist-ported");
const OUT_DIR = resolve(PARITY_DIR, "out");

const SCENARIOS = [
  { id: "sidebar", label: "Sidebar (ChatList + AccountFooter)", width: 320, height: 820 },
  { id: "sidebar-search", label: "Sidebar Search Palette", width: 760, height: 560 },
  { id: "transcript", label: "Transcript (All Turn & Tool Kinds)", width: 920, height: 1400 },
  { id: "composer", label: "Composer (Active Chat + Queue + Footer)", width: 820, height: 420 },
  { id: "composer-blank", label: "Composer (Blank New Chat Screen)", width: 920, height: 640 },
  { id: "model-picker", label: "Model Picker Popover", width: 520, height: 560 },
  { id: "activity-approval", label: "Activity Tray (Approval)", width: 760, height: 340 },
  { id: "activity-question", label: "Activity Tray (Questionnaire)", width: 760, height: 460 },
  { id: "activity-secret", label: "Activity Tray (Secret Request)", width: 760, height: 360 },
  { id: "needs-you", label: "NeedsYou Bell + Popover List", width: 520, height: 460 },
  { id: "window-full", label: "Full Desktop Window (1280x820)", width: 1280, height: 820 },
];

const ALL_MODES = ["light", "dark"];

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
  let referenceOnly = false;
  let skipBuild = false;
  let scenarioFilter = null;
  let modeFilter = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === "--reference-only") referenceOnly = true;
    else if (arg === "--skip-build") skipBuild = true;
    else if (arg === "--scenario" && argv[i + 1]) {
      scenarioFilter = new Set(argv[++i].split(",").map((s) => s.trim()));
    } else if (arg === "--mode" && argv[i + 1]) {
      modeFilter = new Set(argv[++i].split(",").map((s) => s.trim()));
    }
  }

  return { referenceOnly, skipBuild, scenarioFilter, modeFilter };
}

function runViteBuild(configRelPath) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn("pnpm", ["exec", "vite", "build", "--config", configRelPath], {
      cwd: RENDERER_DIR,
      stdio: "inherit",
    });

    child.on("error", rejectPromise);
    child.on("exit", (code) => {
      if (code === 0) resolvePromise();
      else rejectPromise(new Error(`vite build (${configRelPath}) failed with exit code ${String(code)}`));
    });
  });
}

async function startStaticServer(rootDir, defaultFile) {
  const server = createServer(async (req, res) => {
    try {
      const rawUrl = req.url ?? "/";
      const pathname = decodeURIComponent(rawUrl.split("?", 1)[0] || "/");
      const rel = pathname === "/" ? defaultFile : pathname.replace(/^\/+/u, "");
      const target = resolve(rootDir, normalize(rel));

      if (!target.startsWith(rootDir)) {
        res.statusCode = 403;
        res.end("Forbidden");

        return;
      }

      const info = await stat(target).catch(() => null);

      if (info === null || !info.isFile()) {
        res.statusCode = 404;
        res.end("Not Found");

        return;
      }

      const body = await readFile(target);
      res.setHeader("Content-Type", MIME_TYPES.get(extname(target)) ?? "application/octet-stream");
      res.setHeader("Cache-Control", "no-store");
      res.end(body);
    } catch (error) {
      res.statusCode = 500;
      res.end(String(error));
    }
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });

  const address = server.address();

  if (address === null || typeof address === "string") {
    throw new Error("Failed to resolve ephemeral server port");
  }

  return {
    origin: `http://127.0.0.1:${String(address.port)}`,
    close: () =>
      new Promise((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}

async function captureScenario(browser, origin, htmlFile, scenario, mode, outPath) {
  const context = await browser.newContext({
    viewport: { width: scenario.width, height: scenario.height },
    deviceScaleFactor: 1,
    colorScheme: mode,
    reducedMotion: "reduce",
  });

  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];

  page.on("pageerror", (error) => {
    pageErrors.push(error.message || String(error));
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  const url = `${origin}/${htmlFile}?scenario=${encodeURIComponent(scenario.id)}&mode=${encodeURIComponent(mode)}`;

  try {
    await page.goto(url, { waitUntil: "networkidle" });
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (let i = 0; i < 4; i += 1) {
        await new Promise((r) => requestAnimationFrame(r));
      }
      await new Promise((r) => setTimeout(r, 60));
      await new Promise((r) => requestAnimationFrame(r));
    });

    const paintStats = await page.evaluate(() => {
      const root = document.getElementById("root");
      const rect = root?.getBoundingClientRect();
      const textLen = (document.body.innerText ?? "").trim().length;
      const elementCount = document.body.querySelectorAll("*").length;

      return {
        width: rect?.width ?? 0,
        height: rect?.height ?? 0,
        textLen,
        elementCount,
      };
    });

    const buffer = await page.screenshot({ path: outPath, type: "png", animations: "disabled" });

    return { buffer, pageErrors, consoleErrors, paintStats };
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
          img.onload = () => resolveImg(img);
          img.onerror = (err) => rejectImg(err);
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
            // Bright magenta for real pixel diffs
            dst[i] = 255;
            dst[i + 1] = 31;
            dst[i + 2] = 122;
            dst[i + 3] = 255;
          } else {
            // Amber for subpixel / antialiasing-only diffs (1..4)
            dst[i] = 245;
            dst[i + 1] = 158;
            dst[i + 2] = 11;
            dst[i + 3] = 255;
          }
        } else {
          // Dimmed grayscale base for matching pixels
          const luma = Math.round(dataA[i] * 0.299 + dataA[i + 1] * 0.587 + dataA[i + 2] * 0.114);
          const dimmed = Math.round(luma * 0.32);
          dst[i] = dimmed;
          dst[i + 1] = dimmed;
          dst[i + 2] = dimmed;
          dst[i + 3] = 255;
        }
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

function formatMarkdownTable(rows, referenceOnly) {
  if (referenceOnly) {
    const lines = [
      "| Scenario | Mode | Size | Elements | Text Chars | Runtime Errors |",
      "| --- | --- | --- | ---: | ---: | ---: |",
    ];

    for (const row of rows) {
      const errs = row.refPageErrors.length + row.refConsoleErrors.length;
      lines.push(
        `| \`${row.scenario}\` | ${row.mode} | ${row.width}x${row.height} | ${row.refPaintStats.elementCount} | ${row.refPaintStats.textLen} | ${errs} |`,
      );
    }

    return lines.join("\n");
  }

  const lines = [
    "| Scenario | Mode | Size | Exact Diff (Δ>0) | Perceptual Diff (Δ>4) | Ref Errors | Port Errors |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: |",
  ];

  for (const row of rows) {
    const refErrs = row.refPageErrors.length + row.refConsoleErrors.length;
    const portErrs = row.portPageErrors.length + row.portConsoleErrors.length;
    lines.push(
      `| \`${row.scenario}\` | ${row.mode} | ${row.width}x${row.height} | ${row.diff.exactDiffPct.toFixed(3)}% | ${row.diff.perceptualDiffPct.toFixed(3)}% | ${refErrs} | ${portErrs} |`,
    );
  }

  return lines.join("\n");
}

async function main() {
  const { referenceOnly, skipBuild, scenarioFilter, modeFilter } = parseArgs(process.argv.slice(2));
  const selectedScenarios = SCENARIOS.filter(
    (s) => scenarioFilter === null || scenarioFilter.has(s.id),
  );
  const selectedModes = ALL_MODES.filter((m) => modeFilter === null || modeFilter.has(m));

  await mkdir(OUT_DIR, { recursive: true });

  if (!skipBuild) {
    console.log("Building reference parity harness (original apps/app)...");
    await runViteBuild("parity/vite.reference.config.ts");

    if (!referenceOnly) {
      console.log("Building ported parity harness (apps/renderer)...");
      await runViteBuild("parity/vite.ported.config.ts");
    }
  }

  const refServer = await startStaticServer(DIST_REFERENCE, "reference.html");
  const portServer = referenceOnly ? null : await startStaticServer(DIST_PORTED, "ported.html");
  const browser = await chromium.launch({ headless: true });

  try {
    const diffContext = referenceOnly ? null : await browser.newContext();
    const diffPage = diffContext === null ? null : await diffContext.newPage();
    const results = [];

    for (const scenario of selectedScenarios) {
      for (const mode of selectedModes) {
        const refPath = join(OUT_DIR, `${scenario.id}-${mode}-ref.png`);
        const refCapture = await captureScenario(
          browser,
          refServer.origin,
          "reference.html",
          scenario,
          mode,
          refPath,
        );

        if (referenceOnly) {
          results.push({
            scenario: scenario.id,
            label: scenario.label,
            mode,
            width: scenario.width,
            height: scenario.height,
            refImage: refPath,
            refPaintStats: refCapture.paintStats,
            refPageErrors: refCapture.pageErrors,
            refConsoleErrors: refCapture.consoleErrors,
          });
          continue;
        }

        const portPath = join(OUT_DIR, `${scenario.id}-${mode}-ported.png`);
        const diffPath = join(OUT_DIR, `${scenario.id}-${mode}-diff.png`);
        const portCapture = await captureScenario(
          browser,
          portServer.origin,
          "ported.html",
          scenario,
          mode,
          portPath,
        );

        const diff = await diffPngBuffers(diffPage, refCapture.buffer, portCapture.buffer, diffPath);

        results.push({
          scenario: scenario.id,
          label: scenario.label,
          mode,
          width: scenario.width,
          height: scenario.height,
          refImage: refPath,
          portImage: portPath,
          diffImage: diffPath,
          refPaintStats: refCapture.paintStats,
          portPaintStats: portCapture.paintStats,
          refPageErrors: refCapture.pageErrors,
          refConsoleErrors: refCapture.consoleErrors,
          portPageErrors: portCapture.pageErrors,
          portConsoleErrors: portCapture.consoleErrors,
          diff,
        });
      }
    }

    if (diffContext !== null) await diffContext.close();

    const report = {
      generatedAt: new Date().toISOString(),
      referenceOnly,
      scenarioCount: selectedScenarios.length,
      modeCount: selectedModes.length,
      results,
    };

    const reportPath = join(OUT_DIR, "report.json");
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

    console.log("\n" + formatMarkdownTable(results, referenceOnly) + "\n");
    console.log(`Report written to: ${reportPath}`);

    const totalErrors = results.reduce(
      (sum, row) =>
        sum +
        row.refPageErrors.length +
        row.refConsoleErrors.length +
        (row.portPageErrors?.length ?? 0) +
        (row.portConsoleErrors?.length ?? 0),
      0,
    );

    if (totalErrors > 0) {
      for (const row of results) {
        const errs = [
          ...row.refPageErrors.map((e) => `[ref pageerror] ${e}`),
          ...row.refConsoleErrors.map((e) => `[ref console.error] ${e}`),
          ...(row.portPageErrors ?? []).map((e) => `[ported pageerror] ${e}`),
          ...(row.portConsoleErrors ?? []).map((e) => `[ported console.error] ${e}`),
        ];

        if (errs.length > 0) {
          console.error(`\nErrors in ${row.scenario} (${row.mode}):`);
          for (const err of errs) console.error(`  ${err}`);
        }
      }
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    await refServer.close();
    if (portServer !== null) await portServer.close();
  }
}

await main();
