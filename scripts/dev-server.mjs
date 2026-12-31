import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";

import { defaultDevHome, findNyteBinary, probeServer, serverRows } from "./server-status.mjs";
import { createTerminal, formatDuration } from "./terminal.mjs";

const repoRoot = resolve(import.meta.dirname, "..");
const serverDir = join(repoRoot, "server");
const nyte = join(serverDir, "nyte");
const home = defaultDevHome(process.env);
const command = process.argv.slice(2);
const term = createTerminal();

if (command[0] === "stop") {
  await stopDevServer();
  process.exit(0);
}

await buildServer("Building the Nyte server");

const status = await probeServer(home, { env: process.env, nyte });

if (status.state === "stopped") {
  await runServerAction("Starting the Nyte server", "start", "Started the Nyte server");
} else if (status.state === "unresponsive") {
  await runServerAction(
    "Restarting the unresponsive Nyte server",
    "restart",
    "Restarted the Nyte server",
    ["--force"],
  );
} else if (status.build !== status.thisBuild) {
  await runServerAction("Restarting the Nyte server", "restart", "Restarted the Nyte server");
} else {
  term.note("The Nyte server is already running on this build", serverRows(status));
}

if (command.length === 0) process.exit(0);

let reloadTimer;
let reloading = false;
let reloadQueued = false;

const watcher = watch(serverDir, { recursive: true }, (_, file) => {
  if (!file?.endsWith(".go") || file.endsWith("_test.go")) return;
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => void reloadServer(), 200);
});

const child = spawn(command[0], command.slice(1), {
  stdio: "inherit",
  env: { ...process.env, NYTE_HOME: home, NYTE_EXECUTABLE: nyte },
});

process.on("SIGINT", () => {});
process.on("SIGHUP", () => {});
process.on("SIGTERM", () => child.kill("SIGTERM"));
child.on("exit", (code) => {
  clearTimeout(reloadTimer);
  watcher.close();
  process.exit(code ?? 1);
});

async function stopDevServer() {
  const binary = findNyteBinary({ env: process.env, repoRoot, home });

  if (binary === undefined) {
    term.fail("Can't find a nyte binary to stop the server", { rows: [["Home", home]] });
    process.exit(1);
  }

  const before = await probeServer(home, { env: process.env, nyte: binary });

  if (before.state === "stopped") {
    term.note("The Nyte server isn't running", [["Home", home]]);

    return;
  }

  const spin = term.spinner("Stopping the Nyte server");
  const result = await capture(binary, ["server", "stop", "--home", home], { cwd: repoRoot });
  const elapsed = spin.stop();

  if (result.code !== 0) {
    term.fail("Couldn't stop the Nyte server", { rows: [["Home", home]] });
    writeOutput(result.output);
    process.exit(result.code);
  }

  term.done(`Stopped the Nyte server (${formatDuration(elapsed)})`, [["Home", home]]);
}

async function buildServer(label) {
  const spin = term.spinner(label);
  const result = await capture("sh", ["scripts/build.sh"], { cwd: serverDir });
  const elapsed = spin.stop();

  if (result.code !== 0) {
    term.fail("Couldn't build the Nyte server");
    writeOutput(result.output);
    process.exit(result.code);
  }

  term.done(`Built the Nyte server (${formatDuration(elapsed)})`);
}

async function runServerAction(label, verb, receipt, extra = []) {
  const spin = term.spinner(label);
  const result = await capture(nyte, ["server", verb, "--home", home, ...extra], {
    cwd: repoRoot,
  });

  if (result.code !== 0) {
    spin.stop();
    term.fail(`Couldn't ${verb} the Nyte server`, { rows: [["Home", home]] });
    writeOutput(result.output);
    process.exit(result.code);
  }

  const after = await probeServer(home, { env: process.env, nyte });

  term.done(`${receipt} (${formatDuration(spin.stop())})`, serverRows(after));
}

async function reloadServer() {
  if (reloading) {
    reloadQueued = true;

    return;
  }
  reloading = true;

  try {
    const spin = term.spinner("Rebuilding the Nyte server");
    const built = await capture("sh", ["scripts/build.sh"], { cwd: serverDir });

    if (built.code !== 0) {
      spin.stop();
      term.warn("Couldn't rebuild the Nyte server; the previous one keeps running");
      writeOutput(built.output);

      return;
    }

    spin.update("Restarting the Nyte server");
    const restarted = await capture(nyte, ["server", "restart", "--home", home], {
      cwd: repoRoot,
    });

    if (restarted.code !== 0) {
      spin.stop();
      term.warn("Couldn't restart the Nyte server; the previous one keeps running");
      writeOutput(restarted.output);

      return;
    }

    const after = await probeServer(home, { env: process.env, nyte });

    term.done(
      `Reloaded the Nyte server (${formatDuration(spin.stop())})`,
      after.build === undefined ? [] : [["Build", after.build]],
    );
  } finally {
    reloading = false;

    if (reloadQueued) {
      reloadQueued = false;
      void reloadServer();
    }
  }
}

function capture(file, args, options) {
  return new Promise((resolveCapture) => {
    const proc = spawn(file, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, NYTE_HOME: home },
      ...options,
    });
    let output = "";
    const collect = (chunk) => {
      output += chunk.toString();
    };

    proc.stdout?.on("data", collect);
    proc.stderr?.on("data", collect);
    proc.on("error", (error) => {
      resolveCapture({ code: 1, output: `${output}${error.message}\n` });
    });
    proc.on("close", (code) => {
      resolveCapture({ code: code ?? 1, output });
    });
  });
}

function writeOutput(output) {
  const trimmed = output.trimEnd();

  if (trimmed !== "") process.stderr.write(`${trimmed}\n`);
}
