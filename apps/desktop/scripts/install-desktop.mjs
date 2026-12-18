import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  openSync,
  readSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const desktop = fileURLToPath(new URL("../", import.meta.url));

const root = join(desktop, "..", "..");

const application = "/Applications/Nyte.app";

const built = join(desktop, "dist", "mac-arm64", "Nyte.app");

const nyte = join(application, "Contents", "Resources", "nyte");

const electron = join(application, "Contents", "MacOS", "Nyte");

const resources = join(application, "Contents", "Resources");

const CLI = [
  "nyte",
  "nyte-tui",
  "nyte.version",
  "nyte-agent.cjs",
  "codemode-worker.cjs",
  "quickjs.wasm",
];

const INSTALL = "--install-built";

const options = process.argv.slice(2).filter((argument) => argument !== "--");

const SERVER = "--server";

if (options[0] === INSTALL) {
  try {
    await install(options[1] !== SERVER);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  process.exit(0);
}

const desktopOnly = options.length === 0;

if (!desktopOnly && options.join(" ") !== SERVER) {
  fail(
    "Usage:\n  pnpm install:desktop  update the app; the server, its engine and their runs keep going\n  pnpm install:server   update the server, engine, TUI and app, and restart the server; running tasks stop",
    2,
  );
}

if (process.platform !== "darwin" || process.arch !== "arm64") {
  fail(`Installing Nyte needs an Apple Silicon Mac; this is ${process.platform}/${process.arch}.`);
}

if (desktopOnly && !existsSync(nyte)) {
  fail(
    `install:desktop keeps the installed server, but there is none in ${application}. Run pnpm install:server first.`,
  );
}

const kept = desktopOnly ? mkdtempSync(join(tmpdir(), "nyte-cli-")) : undefined;

try {
  const started = performance.now();
  const version = desktopOnly
    ? execFileSync(nyte, ["version"], { encoding: "utf8" }).trim()
    : nightlyVersion();

  for (const name of kept === undefined ? [] : CLI) {
    copyFileSync(join(resources, name), join(kept, name));
  }

  // WARNING: Every piece must build under this one version; the server turns away an engine of any other.
  const env = {
    ...process.env,
    NYTE_RELEASE_VERSION: version,
    ...(kept === undefined ? {} : { NYTE_CLI_FROM: kept }),
  };
  const packages = desktopOnly
    ? ["@nyte-ai/desktop"]
    : ["server", "@nyte-ai/agent", "@nyte-ai/desktop", "@nyte-ai/tui"];

  step(
    desktopOnly
      ? `Building the app around the installed server ${version}`
      : `Building Nyte ${version}`,
  );
  run(
    "pnpm",
    [
      "exec",
      "turbo",
      "build",
      ...packages.map((name) => `--filter=${name}`),
      "--output-logs=errors-only",
    ],
    { cwd: root, env },
  );
  run("node", ["scripts/build.mjs", "--compiled", "--package", "--dir", "--mac", "--arm64"], {
    cwd: desktop,
    env,
  });

  const code = await installDetached(desktopOnly);

  if (code === 0) {
    const seconds = Math.round((performance.now() - started) / 1000);
    const server = desktopOnly ? "the server kept running" : "the server restarted";
    process.stderr.write(
      `\nInstalled Nyte ${version} in ${seconds}s; ${server} and its engine is connected.\n`,
    );
    if (desktopOnly) {
      process.stderr.write(
        "Only the app's main process and preload changed: windows load their page from the server, so they still run its renderer and SDK. pnpm install:server updates those.\n",
      );
    }
  } else {
    process.exitCode = code;
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
} finally {
  if (kept !== undefined) rmSync(kept, { recursive: true, force: true });
}

async function install(desktopOnly) {
  step(`Installing ${application}`);
  await quit();
  rmSync(application, { recursive: true, force: true });
  run("ditto", [built, application]);
  if (!desktopOnly) run(nyte, ["server", "restart", "--node", electron]);
  run("open", ["-a", application]);
  await engineConnected();
}

// WARNING: Run from Nyte, the server ends this script's session and NYTE_TREE when it restarts; the install must hold neither.
async function installDetached(desktopOnly) {
  const log = join(mkdtempSync(join(tmpdir(), "nyte-install-")), "install.log");
  const written = openSync(log, "w");
  const { NYTE_TREE: _tree, ...env } = process.env;
  const child = spawn(
    process.execPath,
    [import.meta.filename, INSTALL, ...(desktopOnly ? [] : [SERVER])],
    { cwd: desktop, env, detached: true, stdio: ["ignore", written, written] },
  );
  closeSync(written);

  const exited = new Promise((resolveExit, rejectExit) => {
    child.once("error", rejectExit);
    child.once("exit", (code, signal) => resolveExit(signal === null ? (code ?? 1) : 1));
  });
  const reading = openSync(log, "r");
  const chunk = Buffer.alloc(64 * 1024);
  let done = false;
  void exited.finally(() => {
    done = true;
  });

  process.stderr.write(`\nThe install goes on if this command ends; it logs to ${log}\n`);

  try {
    for (;;) {
      const finished = done;
      let read;

      while ((read = readSync(reading, chunk, 0, chunk.length, null)) > 0) {
        process.stderr.write(chunk.subarray(0, read));
      }

      if (finished) return await exited;
      await sleep(200);
    }
  } finally {
    closeSync(reading);
  }
}

async function engineConnected() {
  const deadline = Date.now() + 30_000;
  let status;

  while (Date.now() < deadline) {
    const printed = spawnSync(nyte, ["server", "status", "--json"], { encoding: "utf8" });
    status = printed.status === 0 ? JSON.parse(printed.stdout) : undefined;

    if (status?.engine === "connected") return;
    await sleep(500);
  }

  const log = status === undefined ? "the server log" : join(status.home, "server", "server.log");

  throw new Error(`Nyte is installed, but its engine didn't connect within 30s. See ${log}.`);
}

function nightlyVersion() {
  const time = new Date().toISOString().slice(11, 19).replaceAll(":", "");

  return execFileSync("node", ["scripts/release-version.mjs", "resolve", "--nightly"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GITHUB_RUN_NUMBER: String(Math.max(1, Number(time))) },
  })
    .trim()
    .replace(/^version=/u, "");
}

function running() {
  return (
    spawnSync("lsappinfo", ["find", "bundleid=ai.nyte.desktop"], {
      encoding: "utf8",
    }).stdout.trim() !== ""
  );
}

async function quit() {
  if (!running()) return;
  run("osascript", ["-e", 'tell application id "ai.nyte.desktop" to quit']);
  const deadline = Date.now() + 120_000;

  while (running()) {
    if (Date.now() > deadline) throw new Error("Nyte didn't quit within 2 minutes.");
    await sleep(500);
  }
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: desktop, stdio: "inherit", ...options });

  if (result.error) throw result.error;

  if (result.status !== 0) {
    throw new Error(`${[command, ...args].join(" ")} exited with code ${result.status}.`);
  }
}

function step(label) {
  process.stderr.write(`\n▸ ${label}\n`);
}

function fail(message, code = 1) {
  process.stderr.write(`\n✗ ${message}\n`);
  process.exit(code);
}
