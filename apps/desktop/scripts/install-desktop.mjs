import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- repo build scripts share scripts/terminal.mjs without making root a package dependency
import { createTerminal, formatDuration } from "../../../scripts/terminal.mjs";
import {
  installMode,
  migrationRefusal,
  parseOptions,
  readDatabase,
  sourceHashes,
  STAGED_FOLDER,
  stagedFolder,
  USAGE,
  versionPlan,
} from "./install-plan.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));

const term = createTerminal();

const application = "/Applications/Nyte.app";

const applicationNyte = join(application, "Contents", "Resources", "nyte");

const home = process.env["NYTE_HOME"] || join(homedir(), ".nyte");

const updates = join(home, "updates");

const stagedJson = join(updates, "staged.json");

const restartServer = join(updates, "restart-server");

const sourcesJson = join(updates, "sources.json");

const headTree = join(home, "build", "head");

const CLI = [
  "nyte",
  "nyte-tui",
  "nyte.version",
  "nyte-agent.cjs",
  "codemode-worker.cjs",
  "grok-build-worker.cjs",
  "quickjs.wasm",
  "extensions",
];

const SEEDED = [
  "apps/desktop/resources/adblock.generated.bin",
  "packages/ui/src/glyphs/selected.generated.ts",
];

const options = parseOptions(process.argv.slice(2)) ?? fail(USAGE, 2);

if (process.platform !== "darwin" || process.arch !== "arm64") {
  fail(`Installing Nyte needs an Apple Silicon Mac; this is ${process.platform}/${process.arch}.`);
}

const started = performance.now();

let kept;

try {
  const baseline = readBaseline();

  if (!options.server && baseline === undefined) {
    throw new Error(
      `install:desktop keeps the installed server, but there is none in ${application}. Run pnpm install:server first.`,
    );
  }
  const status = serverStatus();
  const tree = options.head ? await prepareHead() : root;

  if (options.server) refuseMismatchedDatabase(tree, status?.home ?? home);

  const hashes = options.server ? await dryRun(tree) : undefined;
  const recorded = JSON.parse(readOptional(sourcesJson) ?? "{}");
  const plan = versionPlan({
    server: options.server,
    baseline,
    recorded,
    hashes: hashes ?? {},
  });
  const version = plan.keep ? baseline.version : nightlyVersion(tree);

  if (plan.keep) {
    kept = mkdtempSync(join(tmpdir(), "nyte-cli-"));

    for (const name of CLI) {
      cpSync(join(baseline.resources, name), join(kept, name), { recursive: true });
    }
  }

  const env = {
    ...process.env,
    NYTE_RELEASE_VERSION: version,
    NYTE_SIGN_TIMESTAMP: "none",
    ...(kept === undefined ? {} : { NYTE_CLI_FROM: kept }),
  };
  const packages = plan.keep
    ? ["@nyte-ai/desktop"]
    : ["server", "@nyte-ai/agent", "@nyte-ai/desktop", "@nyte-ai/tui"];

  term.heading(
    "1/2",
    plan.keep
      ? `Building the app around the ${baseline.staged ? "staged" : "installed"} server, engine and TUI ${version}${options.server ? ", whose sources haven't changed" : ""}`
      : `Building Nyte ${version}`,
  );
  run(
    "pnpm",
    [
      "exec",
      "turbo",
      "build",
      "typecheck",
      ...packages.map((name) => `--filter=${name}`),
      "--output-logs=errors-only",
    ],
    { cwd: tree, env },
  );
  run("node", ["scripts/build.mjs", "--compiled", "--package", "--dir", "--mac", "--arm64"], {
    cwd: join(tree, "apps", "desktop"),
    env,
  });

  const built = join(tree, "apps", "desktop", "dist", "mac-arm64", "Nyte.app");

  if (!plan.keep) {
    const versions = [...Object.entries(recorded), [version, hashes]].slice(-20);
    mkdirSync(updates, { recursive: true });
    writeAtomically(sourcesJson, `${JSON.stringify(Object.fromEntries(versions), null, 2)}\n`);
  }

  const mode = installMode({
    installed: existsSync(application),
    appRunning:
      spawnSync("lsappinfo", ["find", "bundleid=ai.nyte.desktop"], {
        encoding: "utf8",
      }).stdout.trim() !== "",
    serverState: serverStatus()?.state,
  });

  if (mode === "direct") {
    await installDirect(built);
    term.done(`Installed Nyte ${version} (${formatDuration(performance.now() - started)})`, [
      ["App", application],
      ["Mode", "direct (nothing was running)"],
    ]);
  } else {
    await stage(built, { version, tree, parts: plan.parts });
  }
} catch (error) {
  term.fail(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  if (kept !== undefined) rmSync(kept, { recursive: true, force: true });
}

function readBaseline() {
  const staged = JSON.parse(readOptional(stagedJson) ?? "null");
  const app = staged !== null && existsSync(staged.app) ? staged.app : application;
  const resources = join(app, "Contents", "Resources");
  const version = readOptional(join(resources, "nyte.version"))?.trim();

  if (version === undefined || !CLI.every((name) => existsSync(join(resources, name)))) {
    return undefined;
  }

  const pending = app !== application;

  return { app, resources, version, staged: pending, parts: pending ? staged.parts : [] };
}

function serverStatus() {
  for (const nyte of [join(home, "bin", "nyte"), applicationNyte]) {
    if (!existsSync(nyte)) continue;
    const printed = spawnSync(nyte, ["server", "status", "--json"], {
      encoding: "utf8",
      timeout: 15_000,
    });

    if (printed.status === 0) return JSON.parse(printed.stdout);
  }

  return undefined;
}

function refuseMismatchedDatabase(tree, nyteHome) {
  const file = join(nyteHome, "server", "nyte.db");
  const available = readdirSync(join(tree, "server", "store", "migrations")).filter((name) =>
    name.endsWith(".sql"),
  );
  const refusal = migrationRefusal(readDatabase(file), available);

  if (refusal === undefined) return;
  const fix = options.head
    ? "Build without --head, from the working tree that has it."
    : "Build from a tree with every migration the running server applied.";

  throw new Error(
    `The running server's database ${file} doesn't match this build: ${refusal}. Its server would refuse the database, so nothing was built or staged. ${fix}`,
  );
}

async function dryRun(tree) {
  const spin = term.spinner("Checking server, engine, and TUI inputs");
  const { NYTE_RELEASE_VERSION: _version, ...env } = process.env;

  try {
    const printed = await execAsync(
      "pnpm",
      [
        "exec",
        "turbo",
        "build",
        "--filter=server",
        "--filter=@nyte-ai/agent",
        "--filter=@nyte-ai/tui",
        "--dry=json",
      ],
      { cwd: tree, env },
    );

    return sourceHashes(JSON.parse(printed));
  } finally {
    spin.stop();
  }
}

async function prepareHead() {
  const commit = git(root, "rev-parse", "HEAD");
  const spin = term.spinner(`Checking out ${commit.slice(0, 10)} in ${headTree}`);

  try {
    if (existsSync(join(headTree, ".git"))) {
      git(headTree, "checkout", "--quiet", "--force", "--detach", commit);
      git(headTree, "clean", "-fdq");
    } else {
      git(root, "worktree", "prune");
      mkdirSync(dirname(headTree), { recursive: true });
      git(root, "worktree", "add", "--quiet", "--detach", headTree, commit);
    }

    spin.update(`Installing dependencies in ${headTree}`);
    await execAsync("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], {
      cwd: headTree,
    });

    for (const path of SEEDED) {
      const from = join(root, path);
      const to = join(headTree, path);

      if (existsSync(from) && readOptional(to, null)?.equals(readFileSync(from)) !== true) {
        cpSync(from, to, { preserveTimestamps: true });
      }
    }

    term.done(`Prepared ${commit.slice(0, 10)} (${formatDuration(spin.stop())})`);

    return headTree;
  } finally {
    spin.stop();
  }
}

function nightlyVersion(tree) {
  const time = new Date().toISOString().slice(11, 19).replaceAll(":", "");

  return execFileSync("node", ["scripts/release-version.mjs", "resolve", "--nightly"], {
    cwd: tree,
    encoding: "utf8",
    env: { ...process.env, GITHUB_RUN_NUMBER: String(Math.max(1, Number(time))) },
  })
    .trim()
    .replace(/^version=/u, "");
}

async function stage(built, { version, tree, parts }) {
  const builtAt = new Date();
  const folder = join(updates, stagedFolder(version, builtAt));
  const app = join(folder, "Nyte.app");
  const spin = term.spinner(`Staging ${app}`);

  try {
    mkdirSync(updates, { recursive: true });
    const incoming = mkdtempSync(join(updates, ".incoming-"));

    chmodSync(incoming, 0o755);
    await execAsync("ditto", [built, join(incoming, "Nyte.app")]);
    renameSync(incoming, folder);

    const manifest = {
      version,
      app,
      built_at: builtAt.toISOString(),
      source: {
        commit: git(tree, "rev-parse", "HEAD"),
        dirty: git(tree, "status", "--porcelain") !== "",
      },
      parts,
    };
    const updatesServer = parts.some((part) => part !== "app");

    if (updatesServer) writeAtomically(restartServer, version);
    writeAtomically(stagedJson, `${JSON.stringify(manifest, null, 2)}\n`);
    removeStaged(basename(folder));
    spin.stop();

    const serverNote = updatesServer
      ? "updates if it can restart without losing work"
      : `stays on ${version}`;

    term.done(`Staged Nyte ${version} (${formatDuration(performance.now() - started)})`, [
      ["App", app],
      ["Parts", parts.join(", ")],
      ["Server", serverNote],
      ["Next", "Click Restart Nyte"],
    ]);
  } finally {
    spin.stop();
  }
}

function removeStaged(keep) {
  for (const entry of existsSync(updates) ? readdirSync(updates) : []) {
    if (entry !== keep && (STAGED_FOLDER.test(entry) || entry.startsWith(".incoming-"))) {
      rmSync(join(updates, entry), { recursive: true, force: true });
    }
  }
}

async function installDirect(built) {
  const spin = term.spinner(`Installing ${application}`);

  try {
    rmSync(application, { recursive: true, force: true });
    await execAsync("ditto", [built, application]);
    rmSync(stagedJson, { force: true });
    rmSync(restartServer, { force: true });
    removeStaged(undefined);
    await execAsync("open", ["-a", application]);
    spin.update("Waiting for engine to connect");
    await engineConnected();
  } finally {
    spin.stop();
  }
}

async function engineConnected() {
  const deadline = Date.now() + 30_000;
  let status;

  while (Date.now() < deadline) {
    const printed = spawnSync(applicationNyte, ["server", "status", "--json"], {
      encoding: "utf8",
    });

    status = printed.status === 0 ? JSON.parse(printed.stdout) : undefined;

    if (status?.engine === "connected") return;
    await sleep(500);
  }

  const log = status === undefined ? "the server log" : join(status.home, "server", "server.log");

  throw new Error(`Nyte is installed, but its engine didn't connect within 30s. See ${log}.`);
}

function writeAtomically(file, text) {
  const temporary = `${file}.${process.pid}.tmp`;

  writeFileSync(temporary, text);
  renameSync(temporary, file);
}

function readOptional(file, encoding = "utf8") {
  try {
    return readFileSync(file, encoding);
  } catch {
    return undefined;
  }
}

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", ...options });

  if (result.error) throw result.error;

  if (result.status !== 0) {
    throw new Error(`${[command, ...args].join(" ")} exited with code ${result.status}.`);
  }
}

function execAsync(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      ...options,
    });
    let stdout = "";
    let stderr = "";

    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else {
        if (stderr.trim() !== "") process.stderr.write(`${stderr.trimEnd()}\n`);
        reject(new Error(`${[command, ...args].join(" ")} exited with code ${code ?? 1}.`));
      }
    });
  });
}

function fail(message, code = 1) {
  term.fail(message);
  process.exit(code);
}
