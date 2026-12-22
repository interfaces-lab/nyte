import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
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
import {
  installMode,
  migrationRefusal,
  parseOptions,
  parseSources,
  parseStaged,
  readDatabase,
  rememberSources,
  sourceHashes,
  STAGED_FOLDER,
  stagedFolder,
  stagedManifest,
  USAGE,
  versionPlan,
} from "./install-plan.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));

const application = "/Applications/Nyte.app";

const applicationNyte = join(application, "Contents", "Resources", "nyte");

const home = process.env["NYTE_HOME"] || join(homedir(), ".nyte");

const updates = join(home, "updates");

const stagedJson = join(updates, "staged.json");

const sourcesJson = join(updates, "sources.json");

const headTree = join(home, "build", "head");

const CLI = [
  "nyte",
  "nyte-tui",
  "nyte.version",
  "nyte-agent.cjs",
  "codemode-worker.cjs",
  "quickjs.wasm",
];

// WARNING: a fresh worktree lacks these gitignored files; without them it fetches EasyList and may pick another icon set.
const SEEDED = [
  "apps/desktop/resources/adblock.generated.bin",
  "packages/ui/src/glyphs/selected.generated.ts",
];

const options = parseOptions(process.argv.slice(2)) ?? fail(USAGE, 2);

if (process.platform !== "darwin" || process.arch !== "arm64") {
  fail(`Installing Nyte needs an Apple Silicon Mac; this is ${process.platform}/${process.arch}.`);
}

let kept;

try {
  const started = performance.now();
  const baseline = readBaseline();

  if (!options.server && baseline === undefined) {
    throw new Error(
      `install:desktop keeps the installed server, but there is none in ${application}. Run pnpm install:server first.`,
    );
  }
  const status = serverStatus();
  const tree = options.head ? prepareHead() : root;

  if (options.server) refuseMismatchedDatabase(tree, status?.home ?? home);

  const hashes = options.server ? sourceHashes(dryRun(tree)) : undefined;
  const plan = versionPlan({
    server: options.server,
    baseline,
    recorded: parseSources(readOptional(sourcesJson) ?? "{}"),
    hashes: hashes ?? {},
  });
  const version = plan.keep ? baseline.version : nightlyVersion(tree);

  if (plan.keep) {
    kept = mkdtempSync(join(tmpdir(), "nyte-cli-"));

    for (const name of CLI) copyFileSync(join(baseline.resources, name), join(kept, name));
  }

  // WARNING: Every piece must build under this one version; the server turns away an engine of any other.
  const env = {
    ...process.env,
    NYTE_RELEASE_VERSION: version,
    ...(kept === undefined ? {} : { NYTE_CLI_FROM: kept }),
  };
  const packages = plan.keep
    ? ["@nyte-ai/desktop"]
    : ["server", "@nyte-ai/agent", "@nyte-ai/desktop", "@nyte-ai/tui"];

  step(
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

  if (hashes !== undefined && !plan.keep) {
    mkdirSync(updates, { recursive: true });
    const recorded = parseSources(readOptional(sourcesJson) ?? "{}");
    writeAtomically(
      sourcesJson,
      `${JSON.stringify(rememberSources(recorded, version, hashes), null, 2)}\n`,
    );
  }

  const seconds = () => Math.round((performance.now() - started) / 1000);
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
    process.stderr.write(
      `\nInstalled Nyte ${version} in ${seconds()}s. Nothing was running, so it went straight to ${application}.\n`,
    );
  } else {
    const app = stage(built, { version, tree, parts: plan.parts });
    const restart = plan.parts.some((part) => part !== "app")
      ? "Settings → General restarts the app into it, then Settings → Server restarts the server into the new version."
      : `Settings → General restarts the app into it; the server stays on ${version}.`;
    process.stderr.write(
      `\nStaged Nyte ${version} (${plan.parts.join(", ")}) in ${seconds()}s, and stopped nothing:\n  ${app}\n${restart}\n`,
    );
  }

  if (!options.server) {
    process.stderr.write(
      "Only the app's main process and preload change: windows load their page from the server, so they still run its renderer and SDK. pnpm install:server updates those.\n",
    );
  }
} catch (error) {
  process.stderr.write(`\n✗ ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  if (kept !== undefined) rmSync(kept, { recursive: true, force: true });
}

function readBaseline() {
  const staged = parseStaged(readOptional(stagedJson) ?? "");
  const app = staged !== undefined && existsSync(staged.app) ? staged.app : application;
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

    if (printed.status === 0) {
      try {
        return JSON.parse(printed.stdout);
      } catch {
        return undefined;
      }
    }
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

function dryRun(tree) {
  const { NYTE_RELEASE_VERSION: _version, ...env } = process.env;
  const printed = execFileSync(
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
    { cwd: tree, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );

  return JSON.parse(printed);
}

// WARNING: The worktree is this script's own: each run forces it to HEAD and cleans it, so work left there is lost.
function prepareHead() {
  const commit = git(root, "rev-parse", "HEAD");
  step(`Checking out ${commit.slice(0, 10)} in ${headTree}`);

  if (existsSync(join(headTree, ".git"))) {
    git(headTree, "checkout", "--quiet", "--force", "--detach", commit);
    git(headTree, "clean", "-fdq");
  } else {
    git(root, "worktree", "prune");
    mkdirSync(dirname(headTree), { recursive: true });
    git(root, "worktree", "add", "--quiet", "--detach", headTree, commit);
  }
  run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], { cwd: headTree });

  for (const path of SEEDED) {
    const from = join(root, path);
    const to = join(headTree, path);

    if (existsSync(from) && readOptional(to, null)?.equals(readFileSync(from)) !== true) {
      cpSync(from, to, { preserveTimestamps: true });
    }
  }

  return headTree;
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

function stage(built, { version, tree, parts }) {
  const builtAt = new Date();
  const folder = join(updates, stagedFolder(version, builtAt));
  const app = join(folder, "Nyte.app");
  step(`Staging ${app}`);
  mkdirSync(updates, { recursive: true });
  const incoming = mkdtempSync(join(updates, ".incoming-"));
  chmodSync(incoming, 0o755);
  run("ditto", [built, join(incoming, "Nyte.app")]);
  renameSync(incoming, folder);

  const manifest = stagedManifest({
    version,
    app,
    builtAt,
    commit: git(tree, "rev-parse", "HEAD"),
    dirty: git(tree, "status", "--porcelain") !== "",
    parts,
  });
  writeAtomically(stagedJson, `${JSON.stringify(manifest, null, 2)}\n`);
  removeStaged(basename(folder));

  return app;
}

function removeStaged(keep) {
  for (const entry of existsSync(updates) ? readdirSync(updates) : []) {
    if (entry !== keep && (STAGED_FOLDER.test(entry) || entry.startsWith(".incoming-"))) {
      rmSync(join(updates, entry), { recursive: true, force: true });
    }
  }
}

async function installDirect(built) {
  step(`Installing ${application}`);
  rmSync(application, { recursive: true, force: true });
  run("ditto", [built, application]);
  rmSync(stagedJson, { force: true });
  removeStaged(undefined);
  run("open", ["-a", application]);
  await engineConnected();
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

function step(label) {
  process.stderr.write(`\n▸ ${label}\n`);
}

function fail(message, code = 1) {
  process.stderr.write(`\n✗ ${message}\n`);
  process.exit(code);
}
