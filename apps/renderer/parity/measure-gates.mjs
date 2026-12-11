#!/usr/bin/env node

import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "@playwright/test";
import electronPath from "electron";

const PARITY_DIR = fileURLToPath(new URL(".", import.meta.url));
const RENDERER_DIR = resolve(PARITY_DIR, "..");
const REPO_ROOT = resolve(RENDERER_DIR, "../..");
const SHELL_DIR = resolve(REPO_ROOT, "apps/shell");
const SERVER_DIR = resolve(REPO_ROOT, "server");
const OUT_DIR = resolve(PARITY_DIR, "out");

const GATES = {
  coldStartMs: 1000,
  keystrokeP95Ms: 16,
  maxOpenFeeds: 10,
  maxClientStores: 0,
};

const FORBIDDEN_STORE_IMPORTS = [
  /from\s+["']zustand(?:\/[^"']*)?["']/u,
  /from\s+["']@reduxjs\/toolkit(?:\/[^"']*)?["']/u,
  /from\s+["']redux(?:\/[^"']*)?["']/u,
  /from\s+["']@tanstack\/react-query(?:\/[^"']*)?["']/u,
  /from\s+["']mobx(?:\/[^"']*)?["']/u,
  /from\s+["']jotai(?:\/[^"']*)?["']/u,
  /from\s+["']recoil(?:\/[^"']*)?["']/u,
  /from\s+["']valtio(?:\/[^"']*)?["']/u,
];

function parseArgs(argv) {
  let samples = 5;
  let staticOnly = false;
  let skipBuild = false;
  let keystrokes = 60;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === "--static-only") staticOnly = true;
    else if (arg === "--skip-build") skipBuild = true;
    else if (arg === "--samples" && argv[i + 1]) samples = Math.max(1, Number(argv[++i]));
    else if (arg === "--keystrokes" && argv[i + 1]) keystrokes = Math.max(10, Number(argv[++i]));
  }

  return { samples, staticOnly, skipBuild, keystrokes };
}

function runCommand(cmd, args, options = {}) {
  return new Promise((resolveCmd, rejectCmd) => {
    const child = spawn(cmd, args, {
      stdio: options.silent ? ["ignore", "pipe", "pipe"] : "inherit",
      ...options,
    });
    let stdout = "";
    let stderr = "";

    if (options.silent) {
      child.stdout?.on("data", (chunk) => {
        stdout += String(chunk);
      });
      child.stderr?.on("data", (chunk) => {
        stderr += String(chunk);
      });
    }

    child.on("error", rejectCmd);
    child.on("exit", (code) => {
      if (code === 0) resolveCmd({ stdout, stderr });
      else {
        rejectCmd(
          new Error(
            `${cmd} ${args.join(" ")} failed (exit ${String(code)})${stderr ? `:\n${stderr}` : ""}`,
          ),
        );
      }
    });
  });
}

const IGNORED_DIRS = new Set(["node_modules", "dist", "dist-ported", "dist-reference", "out"]);

async function walkFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const out = [];

  for (const entry of entries) {
    const full = join(dir, entry.name);

    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      out.push(...(await walkFiles(full)));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }

  return out;
}

const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs", ".css"]);

async function countDirectoryLines(dir) {
  const files = await walkFiles(dir);
  let prodFiles = 0;
  let prodLines = 0;
  let testFiles = 0;
  let testLines = 0;

  for (const file of files) {
    if (!CODE_EXTENSIONS.has(extname(file))) continue;
    const text = await readFile(file, "utf8");
    const lines = text.length === 0 ? 0 : text.split("\n").length;
    const isTest = /\.(?:test|spec|browser-test|electron\.test)\.[cm]?[jt]sx?$/u.test(file);

    if (isTest) {
      testFiles += 1;
      testLines += lines;
    } else {
      prodFiles += 1;
      prodLines += lines;
    }
  }

  return { prodFiles, prodLines, testFiles, testLines, totalLines: prodLines + testLines };
}

async function auditClientStores(srcDir) {
  const files = await walkFiles(srcDir);
  const violations = [];

  for (const file of files) {
    if (!/\.[cm]?[jt]sx?$/u.test(file)) continue;
    if (/\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(file)) continue;

    const text = await readFile(file, "utf8");
    const rel = relative(REPO_ROOT, file);

    for (const pattern of FORBIDDEN_STORE_IMPORTS) {
      if (pattern.test(text)) {
        violations.push({ file: rel, reason: `Matches forbidden store import ${pattern}` });
      }
    }

    if (/(?:^|\/)(?:chat-store|watch-store|session-rows|derived-store)\.ts$/u.test(rel)) {
      violations.push({ file: rel, reason: "Legacy normalized client store module" });
    }
  }

  return violations;
}

async function waitForSocket(socketPath, serverChild, getStderr, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (serverChild.exitCode !== null || serverChild.signalCode !== null) {
      const detail = getStderr().trim();
      throw new Error(
        `Test server exited before creating ${socketPath} (code=${String(serverChild.exitCode)}, signal=${String(serverChild.signalCode)})${detail ? `:\n${detail}` : ""}`,
      );
    }
    const info = await stat(socketPath).catch(() => null);

    if (info !== null) return;
    await new Promise((r) => setTimeout(r, 50));
  }

  const detail = getStderr().trim();
  throw new Error(
    `Timed out waiting for server socket at ${socketPath}${detail ? `:\n${detail}` : ""}`,
  );
}

async function stopPid(pid) {
  if (typeof pid !== "number" || pid <= 0) return;

  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return;
  }

  const deadline = Date.now() + 3000;

  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
      await new Promise((r) => setTimeout(r, 50));
    } catch {
      return;
    }
  }

  try {
    process.kill(pid, "SIGKILL");
  } catch {}
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));

  return Number(sorted[index].toFixed(2));
}

async function measureElectronSession({
  nyteHome,
  rendererDist,
  shellMain,
  measureKeystrokes,
  keystrokes,
}) {
  const launchStart = performance.now();

  const {
    NYTE_RENDERER_URL: _ignoredRendererUrl,
    ELECTRON_RUN_AS_NODE: _ignoredRunAsNode,
    ...baseEnv
  } = process.env;
  const app = await electron.launch({
    executablePath: electronPath,
    args: [shellMain],
    env: {
      ...baseEnv,
      NYTE_HOME: nyteHome,
      NYTE_RENDERER_DIST: rendererDist,
      NYTE_DISABLE_BROWSER_SERVICE: "1",
    },
  });

  const electronPid = app.process().pid;

  try {
    const page = await app.firstWindow();

    await page.waitForFunction(
      () => {
        const marks = window.__nytePerf?.marks?.();

        return typeof marks?.["nyte:chat-list-painted"] === "number";
      },
      { timeout: 15_000 },
    );

    const wallColdStartMs = Number((performance.now() - launchStart).toFixed(2));
    const perfInfo = await page.evaluate(() => ({
      marks: window.__nytePerf?.marks?.() ?? {},
      feedCount: window.__nyteFeeds?.count?.() ?? -1,
      feeds: window.__nyteFeeds?.list?.() ?? [],
    }));

    let keystrokeSamples = [];

    if (measureKeystrokes) {
      const composer = page
        .locator('[contenteditable="true"], textarea, [data-composer-input]')
        .first();
      await composer.waitFor({ state: "visible", timeout: 10_000 });
      await composer.click();
      await page.evaluate(() => {
        window.__nytePerf?.reset?.();
      });

      const chars = "abcdefghijklmnopqrstuvwxyz0123456789 ";

      for (let i = 0; i < keystrokes; i += 1) {
        const ch = chars[i % chars.length];
        await page.keyboard.type(ch, { delay: 0 });
        await page.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
      }

      keystrokeSamples = await page.evaluate(() => [
        ...(window.__nytePerf?.keystrokeSamples?.() ?? []),
      ]);
    }

    return {
      wallColdStartMs,
      rendererMarkMs: Number((perfInfo.marks["nyte:chat-list-painted"] ?? 0).toFixed(2)),
      feedCount: perfInfo.feedCount,
      feeds: perfInfo.feeds,
      keystrokeSamples,
    };
  } finally {
    await app.close().catch(() => undefined);
    await stopPid(electronPid);
  }
}

async function main() {
  const { samples, staticOnly, skipBuild, keystrokes } = parseArgs(process.argv.slice(2));

  await mkdir(OUT_DIR, { recursive: true });

  const storeViolations = await auditClientStores(resolve(RENDERER_DIR, "src"));
  const rendererLines = await countDirectoryLines(resolve(RENDERER_DIR, "src"));
  const shellLines = await countDirectoryLines(resolve(SHELL_DIR, "src"));
  const parityLines = await countDirectoryLines(PARITY_DIR);

  const report = {
    generatedAt: new Date().toISOString(),
    gates: GATES,
    static: {
      clientStoreViolations: storeViolations,
      clientStoreCount: storeViolations.length,
      rendererLines,
      shellLines,
      parityLines,
    },
    runtime: null,
  };

  if (!staticOnly) {
    if (!skipBuild) {
      console.log("Building apps/renderer and apps/shell...");
      await runCommand("pnpm", ["--dir", RENDERER_DIR, "build"]);
      await runCommand("pnpm", ["--dir", SHELL_DIR, "build"]);
    }

    const tempRoot = await mkdtemp(join(tmpdir(), "nyte-g-"));
    const nyteHome = join(tempRoot, "home");
    const serverBin = join(tempRoot, "nyte-bench-server");
    const socketPath = join(nyteHome, "server", "nyte.sock");
    let serverPid = null;

    try {
      console.log("Building isolated Go test server binary...");
      await runCommand(
        "sh",
        [
          "scripts/vt.sh",
          "go",
          "build",
          "-tags",
          "ts_omit_peerapiserver",
          "-o",
          serverBin,
          "./cmd/nyte",
        ],
        { cwd: SERVER_DIR },
      );

      console.log(`Starting isolated server with NYTE_HOME=${nyteHome}...`);
      const serverChild = spawn(
        serverBin,
        ["server", "run", "--engine=false", "--home", nyteHome],
        {
          cwd: tempRoot,
          env: { ...process.env, NYTE_HOME: nyteHome },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let serverStderr = "";
      serverChild.stdout?.on("data", () => undefined);
      serverChild.stderr?.on("data", (chunk) => {
        if (serverStderr.length < 8192) serverStderr += String(chunk);
      });
      serverPid = serverChild.pid ?? null;

      await waitForSocket(socketPath, serverChild, () => serverStderr);

      const rendererDist = resolve(RENDERER_DIR, "dist");
      const shellMain = resolve(SHELL_DIR, "out/main/index.js");

      const coldStartWallSamples = [];
      const coldStartMarkSamples = [];
      let keystrokeSamples = [];
      let feedCount = 0;
      let feeds = [];

      for (let run = 0; run < samples; run += 1) {
        const isLast = run === samples - 1;
        console.log(`Running Electron cold-start sample ${String(run + 1)}/${String(samples)}...`);
        const measured = await measureElectronSession({
          nyteHome,
          rendererDist,
          shellMain,
          measureKeystrokes: isLast,
          keystrokes,
        });

        coldStartWallSamples.push(measured.wallColdStartMs);
        coldStartMarkSamples.push(measured.rendererMarkMs);
        feedCount = measured.feedCount;
        feeds = measured.feeds;
        if (isLast) keystrokeSamples = measured.keystrokeSamples;
      }

      report.runtime = {
        samples,
        coldStartWallMs: {
          samples: coldStartWallSamples,
          min: Math.min(...coldStartWallSamples),
          median: percentile(coldStartWallSamples, 50),
          max: Math.max(...coldStartWallSamples),
          pass: percentile(coldStartWallSamples, 50) < GATES.coldStartMs,
        },
        coldStartMarkMs: {
          samples: coldStartMarkSamples,
          min: Math.min(...coldStartMarkSamples),
          median: percentile(coldStartMarkSamples, 50),
          max: Math.max(...coldStartMarkSamples),
        },
        keystrokeMs: {
          count: keystrokeSamples.length,
          p50: percentile(keystrokeSamples, 50),
          p95: percentile(keystrokeSamples, 95),
          max: keystrokeSamples.length > 0 ? Math.max(...keystrokeSamples) : 0,
          pass:
            keystrokeSamples.length > 0 && percentile(keystrokeSamples, 95) <= GATES.keystrokeP95Ms,
        },
        feeds: {
          count: feedCount,
          list: feeds,
          pass: feedCount >= 0 && feedCount <= GATES.maxOpenFeeds,
        },
      };
    } finally {
      await stopPid(serverPid);
      await rm(tempRoot, { recursive: true, force: true });
    }
  }

  const outPath = join(OUT_DIR, "gates.json");
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  console.log("\n## Nyte Desktop Gate Report\n");
  console.log("| Gate | Target | Measured | Status |");
  console.log("| --- | --- | --- | --- |");

  if (report.runtime !== null) {
    const cs = report.runtime.coldStartWallMs;
    const ks = report.runtime.keystrokeMs;
    const fd = report.runtime.feeds;
    console.log(
      `| Cold start -> painted chat list | < ${GATES.coldStartMs} ms | median ${cs.median} ms (min ${cs.min}, max ${cs.max}, n=${report.runtime.samples}) | ${cs.pass ? "PASS" : "FAIL"} |`,
    );
    console.log(
      `| Keystroke -> paint | <= ${GATES.keystrokeP95Ms} ms | p50 ${ks.p50} ms / p95 ${ks.p95} ms / max ${ks.max} ms (n=${ks.count}) | ${ks.pass ? "PASS" : "FAIL"} |`,
    );
    console.log(
      `| Open feeds | <= ${GATES.maxOpenFeeds} | ${fd.count} (${fd.list.join(", ") || "none"}) | ${fd.pass ? "PASS" : "FAIL"} |`,
    );
  }

  console.log(
    `| Client stores | ${GATES.maxClientStores} | ${storeViolations.length} | ${storeViolations.length === 0 ? "PASS" : "FAIL"} |`,
  );
  console.log(
    `| Lines: apps/renderer/src | report | ${rendererLines.prodLines} prod (${rendererLines.prodFiles} files) + ${rendererLines.testLines} test (${rendererLines.testFiles} files) | INFO |`,
  );
  console.log(
    `| Lines: apps/shell/src | report | ${shellLines.prodLines} prod (${shellLines.prodFiles} files) + ${shellLines.testLines} test (${shellLines.testFiles} files) | INFO |`,
  );
  console.log(`\nReport written to: ${outPath}`);

  const failed =
    storeViolations.length > 0 ||
    (report.runtime !== null &&
      (!report.runtime.coldStartWallMs.pass ||
        !report.runtime.keystrokeMs.pass ||
        !report.runtime.feeds.pass));

  if (failed) process.exitCode = 1;
}

await main();
