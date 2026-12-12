import { createHash } from "node:crypto";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const desktop = fileURLToPath(new URL("../", import.meta.url));

const root = join(desktop, "..", "..");

const serverDir = join(root, "server");

const application = "/Applications/Nyte.app";

const support = join(homedir(), "Library", "Application Support", "Nyte");

const updateLog = join(support, "updates.log");

const stateFile = join(support, "local-install.json");

const bundledNyte = join(application, "Contents", "Resources", "nyte");

const ENGINE = ["nyte-agent.cjs", "codemode-worker.cjs", "quickjs.wasm"];

const dist = join(desktop, "dist");

const DESKTOP_TASKS = new Set([
  "@nyte-ai/desktop#build",
  "@nyte-ai/agent#build",
  "@nyte-ai/tui#build",
  "server#build",
]);

const HOST_TASKS = new Set(["server#build", "@nyte-ai/agent#build"]);

const KNOWN_FLAGS = new Set([
  "--desktop",
  "--host",
  "--direct",
  "--force",
  "--warn-budgets",
  "--help",
  "-h",
]);

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

const stdoutStyle = resolvePresentation(process.stdout);

const stderrStyle = resolvePresentation(process.stderr);

const interactive = process.stdin.isTTY && process.stderr.isTTY && !process.env["CI"];

let activeChild = null;

let activeSpinner = null;

let mutated = false;

let interrupting = false;

process.on("SIGINT", () => {
  if (interrupting) process.exit(130);
  interrupting = true;
  activeSpinner?.stop();
  activeChild?.kill("SIGINT");
  process.stderr.write(
    mutated
      ? "\nStopped waiting. Nyte or its server may still be updating.\n"
      : "\nCanceled. Nothing changed.\n",
  );
  process.exit(130);
});

const parsed = parseArgs(process.argv.slice(2));

if (parsed.help) {
  printHelp();
  process.exit(0);
}

if (parsed.error !== null) {
  printError(parsed.error.headline, parsed.error.rows, parsed.error.next);
  process.exit(2);
}

if (process.platform !== "darwin" || process.arch !== "arm64") {
  printError("Can't install Nyte on this machine, Apple Silicon macOS is required.", [
    ["Platform", `${process.platform}/${process.arch}`],
  ]);
  process.exit(1);
}

try {
  await main(parsed.options);
} catch (error) {
  activeSpinner?.stop();
  const message = error instanceof Error ? error.message : String(error);
  printError(message);
  process.exit(1);
}

async function main(options) {
  const started = performance.now();
  const hasInstalled = existsSync(application);
  const installed = hasInstalled ? bundleVersion() : "none";
  const channel = detectChannel(installed);
  const useUpdater = !options.direct && hasInstalled && channel === "nightly";
  const previous = readState();

  const planSpinner = startProgress("Checking build cache…");
  const turboPlan = inspectTurbo();
  planSpinner.stop();

  const hostChanged =
    options.force || previous === null || previous.hostHash !== turboPlan.hostHash;

  const desktopChanged =
    options.force ||
    !hasInstalled ||
    previous === null ||
    previous.desktopHash !== turboPlan.desktopHash;

  const wantHost = options.host || (!options.desktop && hostChanged);
  const wantDesktop = options.desktop || (!options.host && desktopChanged);

  if (!wantHost && !wantDesktop) {
    printResult(`Nyte ${installed} is up to date`, [
      ["App", application],
      ["Channel", channel],
      ["Cache", `${turboPlan.hits} of ${turboPlan.total} tasks cached`],
    ]);

    return;
  }

  const targetSummary =
    wantDesktop && wantHost ? "desktop and server" : wantDesktop ? "desktop" : "server";

  printContext([
    ["Target", targetSummary],
    ["Installed", installed],
    [
      "Method",
      wantDesktop ? (useUpdater ? "nightly updater" : "direct install") : "server restart",
    ],
    ["Turbo cache", `${turboPlan.hits} of ${turboPlan.total} tasks cached`],
  ]);

  if (!wantDesktop && wantHost) {
    await updateGoHostOnly();
    writeState({
      version: installed,
      hostHash: turboPlan.hostHash,
      desktopHash: turboPlan.desktopHash,
    });
    printResult(`Updated Nyte server`, [
      ["Server", bundledNyte],
      ["Elapsed", formatDuration(performance.now() - started)],
    ]);

    return;
  }

  const tuiVersionFile = join(root, "apps", "tui", "dist", "nyte.version");
  const canReuseVersion =
    !useUpdater && !options.force && turboPlan.tuiHit && existsSync(tuiVersionFile);
  const version = canReuseVersion ? readFileSync(tuiVersionFile, "utf8").trim() : nightlyVersion();

  const buildSpinner = startProgress(
    turboPlan.misses > 0
      ? `Building ${turboPlan.misses} changed ${plural(turboPlan.misses, "package")}…`
      : "Restoring build from Turbo cache…",
  );

  const turboEnv = {
    ...(canReuseVersion ? {} : { NYTE_RELEASE_VERSION: version }),
    ...(options.warnBudgets ? { NYTE_WARN_BUDGETS: "1" } : {}),
  };
  await runAsync(
    "pnpm",
    [
      "exec",
      "turbo",
      "build",
      "--filter=server",
      "--filter=@nyte-ai/agent",
      "--filter=@nyte-ai/desktop",
      "--filter=@nyte-ai/tui",
    ],
    { cwd: root, env: turboEnv },
    buildSpinner,
  );
  buildSpinner.stop();

  for (const name of existsSync(dist) ? readdirSync(dist) : []) {
    if (/^Nyte-.+-mac-arm64\.zip(?:\.blockmap)?$/u.test(name)) rmSync(join(dist, name));
  }

  const packSpinner = startProgress(`Packaging Nyte ${version}…`);
  await runAsync(
    "node",
    [
      "scripts/build.mjs",
      "--compiled",
      ...(options.warnBudgets ? ["--warn-budgets"] : []),
      "--package",
      ...(useUpdater
        ? ["--publish", "never", "--mac", "zip", "--arm64"]
        : ["--dir", "--mac", "--arm64"]),
    ],
    { cwd: desktop, env: { NYTE_RELEASE_VERSION: version } },
    packSpinner,
  );
  packSpinner.stop();

  mutated = true;

  if (useUpdater) {
    await installViaUpdater(version, installed);
  } else {
    await installDirect(version);
  }

  writeState({
    version,
    hostHash: turboPlan.hostHash,
    desktopHash: turboPlan.desktopHash,
  });

  printResult(`Installed Nyte ${version}`, [
    ["App", application],
    ["Server", bundledNyte],
    ["Elapsed", formatDuration(performance.now() - started)],
  ]);
}

async function updateGoHostOnly() {
  const goSpinner = startProgress("Building Go server…");
  await runAsync(
    "pnpm",
    ["exec", "turbo", "build", "--filter=server", "--filter=@nyte-ai/agent"],
    { cwd: root },
    goSpinner,
  );
  goSpinner.stop();

  if (existsSync(join(serverDir, "nyte")) && existsSync(application)) {
    copyFileSync(join(serverDir, "nyte"), bundledNyte);

    for (const name of ENGINE) {
      copyFileSync(join(root, "packages", "agent", "dist", name), join(dirname(bundledNyte), name));
    }
  }

  mutated = true;
  const restartSpinner = startProgress("Restarting the Nyte server…");
  restartHost();
  restartSpinner.stop();
}

async function installDirect(version) {
  const builtApp = join(dist, "mac-arm64", "Nyte.app");

  if (!existsSync(builtApp)) {
    throw new Error(`Couldn't find built app bundle at ${builtApp}.`);
  }

  const installSpinner = startProgress(`Installing Nyte ${version}…`);
  await quit();

  if (existsSync(application)) {
    rmSync(application, { recursive: true, force: true });
  }

  runSync("ditto", [builtApp, application]);
  runSync("open", ["-a", application]);
  restartHost();
  installSpinner.stop();
}

async function installViaUpdater(version, installed) {
  const zip = `Nyte-${version}-mac-arm64.zip`;

  const files = new Map([
    ["/latest-mac.yml", ["nightly-mac.yml", "application/yaml"]],
    ["/nightly-mac.yml", ["nightly-mac.yml", "application/yaml"]],
    [`/${zip}`, [zip, "application/zip"]],
  ]);

  const server = createServer((request, response) => void serve(request, response, files));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));

  const port = server.address().port;
  const feed = `http://127.0.0.1:${port}`;

  try {
    const downloadSpinner = startProgress(`Serving Nyte ${version} to updater…`);
    await quit();
    const offset = logSize();
    runSync("open", ["-a", application, "--env", `NYTE_UPDATE_FEED_PORT=${port}`]);
    await downloaded(offset, feed, version, installed);
    downloadSpinner.stop();

    const applySpinner = startProgress(`Applying Nyte ${version}…`);
    await quit();
    await installedVersion(version);
    runSync("open", ["-a", application]);
    restartHost();
    applySpinner.stop();
  } finally {
    server.close();
  }
}

function inspectTurbo() {
  const result = spawnSync(
    "pnpm",
    [
      "exec",
      "turbo",
      "run",
      "build",
      "--filter=server",
      "--filter=@nyte-ai/agent",
      "--filter=@nyte-ai/desktop",
      "--filter=@nyte-ai/tui",
      "--dry=json",
    ],
    { cwd: root, encoding: "utf8" },
  );

  if (result.status !== 0) {
    throw new Error("Failed to inspect Turbo build graph.");
  }

  const jsonStart = result.stdout.indexOf("{");
  const data = JSON.parse(jsonStart >= 0 ? result.stdout.slice(jsonStart) : result.stdout);
  const tasks = Array.isArray(data.tasks) ? data.tasks : [];

  const hits = tasks.filter((task) => task.cache?.status === "HIT").length;
  const misses = tasks.length - hits;

  const desktopDigest = createHash("sha256");
  const hostDigest = createHash("sha256");
  let tuiHit = false;

  for (const task of tasks) {
    if (DESKTOP_TASKS.has(task.taskId)) {
      desktopDigest.update(`${task.taskId}:${task.hash}\n`);
    }

    if (HOST_TASKS.has(task.taskId)) {
      hostDigest.update(`${task.taskId}:${task.hash}\n`);
    }

    if (task.taskId === "@nyte-ai/tui#build" && task.cache?.status === "HIT") {
      tuiHit = true;
    }
  }

  return {
    total: tasks.length,
    hits,
    misses,
    tuiHit,
    desktopHash: desktopDigest.digest("hex").slice(0, 16),
    hostHash: hostDigest.digest("hex").slice(0, 16),
  };
}

function readState() {
  if (!existsSync(stateFile)) return null;

  try {
    return JSON.parse(readFileSync(stateFile, "utf8"));
  } catch {
    return null;
  }
}

function writeState(state) {
  mkdirSync(support, { recursive: true });
  writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`);
}

function detectChannel(installed) {
  if (existsSync(join(support, "updates.json"))) {
    return JSON.parse(readFileSync(join(support, "updates.json"), "utf8")).channel;
  }

  return installed.includes("-nightly.") ? "nightly" : "stable";
}

function nightlyVersion() {
  const time = new Date().toISOString().slice(11, 19).replaceAll(":", "");
  const runNumber = String(Math.max(1, Number(time)));

  const output = execFileSync("node", ["scripts/release-version.mjs", "resolve", "--nightly"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GITHUB_RUN_NUMBER: runNumber },
  });

  return output.trim().replace(/^version=/u, "");
}

function bundleVersion() {
  return spawnSync(
    "plutil",
    ["-extract", "CFBundleShortVersionString", "raw", join(application, "Contents", "Info.plist")],
    { encoding: "utf8" },
  ).stdout.trim();
}

function running() {
  const listed = spawnSync("lsappinfo", ["find", "bundleid=ai.nyte.desktop"], {
    encoding: "utf8",
  });

  return listed.stdout.trim() !== "";
}

async function quit() {
  if (!running()) return;
  runSync("osascript", ["-e", 'tell application id "ai.nyte.desktop" to quit']);
  await until("Nyte to quit", 120_000, () => !running());
}

function logSize() {
  return existsSync(updateLog) ? readFileSync(updateLog).length : 0;
}

async function downloaded(offset, feed, version, installed) {
  await until(`Nyte to download ${version}`, 300_000, () => {
    const lines = existsSync(updateLog)
      ? readFileSync(updateLog).subarray(offset).toString("utf8").split("\n")
      : [];

    const events = lines.filter((line) => line !== "").map((line) => JSON.parse(line));
    const started = events.find((event) => event.event === "app-started");

    if (started !== undefined && started.feed !== feed) {
      throw new Error(
        `Nyte ${installed} predates NYTE_UPDATE_FEED_PORT. Re-run with --direct to replace ${application}.`,
      );
    }

    const failed = events.find((event) => event.event === "error");

    if (failed !== undefined) throw new Error(`Update failed: ${failed.message}`);

    if (events.some((event) => event.event === "update-not-available")) {
      throw new Error(`Nyte ${installed} did not accept ${version}.`);
    }

    return events.some(
      (event) => event.event === "update-downloaded" && event.targetVersion === version,
    );
  });
}

async function installedVersion(version) {
  await until(`${application} to become ${version}`, 180_000, () => bundleVersion() === version);
}

function restartHost() {
  spawnSync(
    bundledNyte,
    ["server", "restart", "--node", join(application, "Contents", "MacOS", "Nyte")],
    { cwd: desktop, stdio: "ignore" },
  );
}

async function until(label, timeout, done) {
  const deadline = Date.now() + timeout;

  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await sleep(1000);
  }
}

function runSync(command, args, env = {}) {
  const result = spawnSync(command, args, {
    cwd: desktop,
    env: { ...process.env, ...env },
    stdio: "pipe",
    encoding: "utf8",
  });

  if (result.error) throw result.error;

  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim();
    throw new Error(detail === "" ? `${command} exited with code ${result.status}.` : detail);
  }
}

function runAsync(command, args, options, spinner) {
  return new Promise((resolve, reject) => {
    let output = "";

    const child = spawn(command, args, {
      cwd: options.cwd ?? desktop,
      env: { ...process.env, ...options.env },
      stdio: ["ignore", "pipe", "pipe"],
    });

    activeChild = child;

    const onData = (chunk) => {
      output += chunk.toString();
    };

    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);

    child.on("error", (error) => {
      activeChild = null;
      reject(error);
    });

    child.on("close", (code) => {
      activeChild = null;

      if (code === 0) {
        resolve();

        return;
      }

      spinner?.stop();
      const tail = output.trim().split("\n").slice(-12).join("\n");

      if (tail !== "") process.stderr.write(`${tail}\n`);
      reject(new Error(`${command} ${args[0] ?? ""} failed with exit code ${code ?? 1}.`));
    });
  });
}

async function serve(request, response, files) {
  const file = files.get(new URL(request.url ?? "/", "http://127.0.0.1").pathname);

  if (file === undefined || (request.method !== "GET" && request.method !== "HEAD")) {
    response.writeHead(404).end();

    return;
  }

  const path = join(desktop, "dist", file[0]);
  const size = (await stat(path)).size;
  response.writeHead(200, { "Content-Type": file[1], "Content-Length": size });

  if (request.method === "HEAD") response.end();
  else await pipeline(createReadStream(path), response).catch(() => response.destroy());
}

function parseArgs(argv) {
  const options = {
    desktop: false,
    host: false,
    direct: false,
    force: false,
    warnBudgets: false,
  };

  for (const arg of argv) {
    if (arg === "--") continue;

    if (arg === "-h" || arg === "--help") {
      return { help: true, options, error: null };
    }

    if (!KNOWN_FLAGS.has(arg)) {
      const suggestion = suggestFlag(arg);

      return {
        help: false,
        options,
        error: {
          headline: `Unknown option: ${arg}`,
          rows: suggestion === null ? [] : [["Did you mean", suggestion]],
          next: { label: "See available options", command: "pnpm install:desktop --help" },
        },
      };
    }

    if (arg === "--desktop") options.desktop = true;

    if (arg === "--host") options.host = true;

    if (arg === "--direct") options.direct = true;

    if (arg === "--force") options.force = true;

    if (arg === "--warn-budgets") options.warnBudgets = true;
  }

  return { help: false, options, error: null };
}

function suggestFlag(input) {
  for (const flag of KNOWN_FLAGS) {
    if (flag.startsWith(input.slice(0, 4)) && flag.length > 2) return flag;
  }

  return null;
}

function printHelp() {
  const heading = (text) => (stdoutStyle.color ? `\u001B[1;35m${text}\u001B[0m` : text);
  const bold = (text) => (stdoutStyle.color ? `\u001B[1m${text}\u001B[0m` : text);

  const lines = [
    `${heading("Usage:")} pnpm install:desktop [options]`,
    "",
    "Build and install Nyte desktop or its server using Turbo cache",
    "",
    heading("Options:"),
    `  ${bold("--desktop")}       Build and install only the desktop app`,
    `  ${bold("--direct")}        Replace /Applications/Nyte.app directly instead of using the updater`,
    `  ${bold("--force")}         Rebuild and reinstall even when Turbo hashes match`,
    `  ${bold("--host")}          Build and restart only the server`,
    `  ${bold("--warn-budgets")}  Warn instead of failing when startup bundle budgets are exceeded`,
    `  ${bold("-h, --help")}      Show this help page`,
    "",
    heading("Examples:"),
    "  Update whatever changed since the last install:",
    "    pnpm install:desktop",
    "  Restart only the server:",
    "    pnpm install:desktop --host",
    "  Replace the app bundle directly:",
    "    pnpm install:desktop --direct",
  ];

  process.stdout.write(`${lines.join("\n")}\n`);
}

function resolvePresentation(stream) {
  const rich = Boolean(stream.isTTY && process.env["TERM"] !== "dumb");
  const noColor = process.env["NO_COLOR"] !== undefined;
  const force = process.env["FORCE_COLOR"];
  const color = !noColor && (force !== undefined ? force !== "0" && force !== "false" : rich);

  return { rich, color };
}

function paint(style, code, text) {
  return style.color ? `\u001B[${code}m${text}\u001B[0m` : text;
}

function formatRow(label, value) {
  const gutter = stderrStyle.rich ? "  " : "";

  if (label.length >= 16) {
    return `${gutter}${label}\n${gutter}${" ".repeat(16)}${value}`;
  }

  return `${gutter}${label.padEnd(16)}${value}`;
}

function printContext(rows) {
  const body = rows.map(([label, value]) => formatRow(label, value)).join("\n");
  process.stderr.write(`${body}\n\n`);
}

function printResult(headline, rows) {
  const glyph = stderrStyle.rich ? `${paint(stderrStyle, "32", "✓")} ` : "";
  const title = stderrStyle.rich ? paint(stderrStyle, "1", headline) : headline;
  const body = rows.map(([label, value]) => formatRow(label, value)).join("\n");
  process.stderr.write(`${glyph}${title}\n${body}\n`);
}

function printError(headline, rows = [], next = null) {
  const glyph = stderrStyle.rich ? `${paint(stderrStyle, "31", "✗")} ` : "Error: ";
  const lines = [`${glyph}${headline}`];

  for (const [label, value] of rows) {
    lines.push(formatRow(label, value));
  }

  if (next !== null) {
    const gutter = stderrStyle.rich ? "  " : "";
    lines.push(
      "",
      `${gutter}${next.label}:`,
      `${gutter}  ${paint(stderrStyle, "36", next.command)}`,
    );
  }

  process.stderr.write(`${lines.join("\n")}\n`);
}

function startProgress(label) {
  if (!interactive || !stderrStyle.rich) {
    process.stderr.write(`${label}\n`);

    return { stop() {} };
  }

  const started = performance.now();
  let frame = 0;

  const render = () => {
    const elapsed = formatDuration(performance.now() - started);
    const glyph = FRAMES[frame++ % FRAMES.length];
    process.stderr.write(`\r\u001B[2K  ${glyph} ${label} ${elapsed}`);
  };

  process.stderr.write("\u001B[?25l");
  render();
  const timer = setInterval(render, 80);

  const handle = {
    stop() {
      clearInterval(timer);
      process.stderr.write("\r\u001B[2K\u001B[?25h");

      if (activeSpinner === handle) activeSpinner = null;
    },
  };

  activeSpinner = handle;

  return handle;
}

function formatDuration(ms) {
  if (ms < 1000) return `${Math.round(ms)}ms`;

  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms - minutes * 60_000) / 1000);

  return `${minutes}m ${seconds}s`;
}

function plural(count, word) {
  return count === 1 ? word : `${word}s`;
}
