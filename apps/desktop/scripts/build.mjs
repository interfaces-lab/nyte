import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { restoreDesktopAssets } from "./assets.mjs";
import packageMetadata from "../package.json" with { type: "json" };
import { artifacts } from "./artifacts.mjs";
import {
  bold,
  dim,
  failure,
  formatDuration,
  formatBytes,
  green,
  heading,
  lineLog,
  livePanel,
  success,
  table,
} from "./terminal.mjs";

const desktopRoot = join(import.meta.dirname, "..");

const args = process.argv.slice(2);

const packageIndex = args.indexOf("--package");

const shouldPackage = packageIndex !== -1;

const PLATFORM_FLAGS = new Set([
  "--mac",
  "--macos",
  "-m",
  "-o",
  "--linux",
  "-l",
  "--win",
  "--windows",
  "-w",
]);

const requestedBuilderArgs = shouldPackage ? args.slice(packageIndex + 1) : [];

const builderArgs =
  shouldPackage && !requestedBuilderArgs.some((argument) => PLATFORM_FLAGS.has(argument))
    ? [...requestedBuilderArgs, ...hostDesktopFlags()]
    : requestedBuilderArgs;

const assetsIndex = args.indexOf("--assets");

const assets = assetsIndex === -1 ? undefined : args[assetsIndex + 1];

if (assetsIndex !== -1) {
  if (
    !shouldPackage ||
    assets === undefined ||
    assets.startsWith("-") ||
    assetsIndex + 1 >= packageIndex
  ) {
    failure("Use --assets <directory> before --package.");
    process.exit(2);
  }

  await restoreDesktopAssets(assets).catch((error) => {
    failure(error.message);
    process.exit(1);
  });
}

const turboStream = process.env.TURBO_HASH !== undefined && process.env.TURBO_IS_TUI === undefined;

const live = process.stdout.isTTY && !turboStream;

const githubActions = process.env.GITHUB_ACTIONS === "true";

let panel;

const compiled =
  assets === undefined &&
  shouldPackage &&
  (process.env.TURBO_HASH !== undefined || args.includes("--compiled"));

const stages = [
  { title: "Electron", run: () => pnpm("exec", "install-electron") },
  { title: "Ad-block lists", run: () => node("scripts/build-adblock.mjs") },
];

if (!compiled) {
  stages.push(
    {
      title: "Compile main, preload, renderer",
      tail: true,
      run: () => pnpm("exec", "electron-vite", "build", "--logLevel", "info"),
    },
    {
      title: "Startup budgets",
      run: () =>
        node(
          "scripts/check-startup-bundle.mjs",
          ...(args.includes("--warn-budgets") || process.env.NYTE_WARN_BUDGETS === "1"
            ? ["--warn-budgets"]
            : []),
        ),
    },
  );
}

const bundlesCli = process.platform !== "win32";

if (shouldPackage && !compiled) {
  if (assets === undefined) {
    stages.push(
      {
        title: "Canvas shell",
        tail: true,
        run: () => pnpm("--dir", "../../packages/canvas", "build"),
      },
      { title: "Web app", tail: true, run: () => pnpm("--dir", "../app", "build") },
    );
  }

  if (bundlesCli) {
    stages.push(
      { title: "nyte CLI", tail: true, run: () => pnpm("--dir", "../tui", "build") },
      {
        title: "nyte server",
        tail: true,
        run: () => pnpm("exec", "turbo", "build", "--filter=server"),
      },
    );
  }
}

if (compiled && !existsSync(join(desktopRoot, "..", "app", "dist", "index.html"))) {
  failure("apps/app/dist is missing. Run `pnpm --dir apps/app build` first.");
  process.exit(1);
}

if (
  compiled &&
  !existsSync(join(desktopRoot, "..", "..", "packages", "canvas", "dist", "shell", "index.html"))
) {
  failure("packages/canvas/dist/shell is missing. Run `pnpm --dir packages/canvas build` first.");
  process.exit(1);
}

if (compiled && bundlesCli && !existsSync(join(desktopRoot, "..", "tui", "dist", "nyte"))) {
  failure("apps/tui/dist/nyte is missing. Run `pnpm build:tui` first.");
  process.exit(1);
}

if (compiled && bundlesCli && !existsSync(join(desktopRoot, "..", "..", "server", "nyte"))) {
  failure("server/nyte is missing. Run `pnpm build:server` first.");
  process.exit(1);
}

if (shouldPackage) {
  stages.push({
    title: `Package ${builderArgs.join(" ")}`,
    tail: true,
    attempts: 3,
    run: () =>
      pnpm("exec", "electron-builder", "--config", "electron-builder.config.ts", ...builderArgs),
  });
}

const outputDir = join(desktopRoot, shouldPackage ? "dist" : "out");

process.stdout.write(
  `${bold(`${packageMetadata.name} ${packageMetadata.version}`)} ${dim(`→ ${relative(process.cwd(), outputDir) || "."}`)}\n`,
);

const started = performance.now();

const packageStartedAt = Date.now();

for (const [index, stage] of stages.entries()) {
  const step = `${index + 1}/${stages.length}`;

  if (githubActions) process.stdout.write(`::group::${step} ${stage.title}\n`);
  else heading(step, stage.title);
  const stageStarted = performance.now();
  const { code, output } = await runStage(stage);
  const elapsed = formatDuration(performance.now() - stageStarted);

  if (githubActions) process.stdout.write("::endgroup::\n");

  if (code !== 0) {
    if (output !== undefined) process.stdout.write(output);
    failure(`${stage.title} failed ${dim(`(exit ${code}, ${elapsed})`)}`);
    process.exit(code);
  }

  success(`${stage.title} ${dim(elapsed)}`);
}

process.stdout.write(`\n${green("Done")} ${dim(formatDuration(performance.now() - started))}\n`);

process.stdout.write(`${outputDir}\n`);

if (shouldPackage) {
  const rows = artifacts(outputDir, packageStartedAt).map(({ name, size }) => [
    name,
    size === undefined ? "" : dim(formatBytes(size)),
  ]);

  process.stdout.write(table(rows, { align: ["left", "right"] }));
}

async function runStage(stage, attempt = 1) {
  panel =
    stage.tail === true ? (live ? livePanel() : turboStream ? lineLog() : undefined) : undefined;
  const result = await stage.run();
  const attempts = stage.attempts ?? 1;

  if (result.code === 0 || attempt === attempts) return result;

  if (result.output !== undefined) process.stdout.write(result.output);
  process.stdout.write(
    `${dim(`${stage.title} failed (attempt ${attempt} of ${attempts}). Trying again.`)}\n`,
  );

  return runStage(stage, attempt + 1);
}

function hostDesktopFlags() {
  const result = spawnSync(
    process.execPath,
    [join(desktopRoot, "..", "..", "scripts", "release-targets.mjs"), "desktop"],
    { encoding: "utf8" },
  );

  if (result.status !== 0) {
    failure(result.stderr.trim());
    process.exit(2);
  }

  return result.stdout.trim().split(" ");
}

function node(script, ...rest) {
  return run(process.execPath, [join(desktopRoot, script), ...rest]);
}

function pnpm(...rest) {
  return process.platform === "win32" ? run("pnpm.cmd", rest, { shell: true }) : run("pnpm", rest);
}

function run(command, commandArgs, options) {
  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, {
      cwd: desktopRoot,
      stdio: panel === undefined ? "inherit" : ["inherit", "pipe", "pipe"],
      env: { ...process.env, FORCE_COLOR: live ? "1" : process.env.FORCE_COLOR },
      ...options,
    });

    const push = (chunk) => panel?.push(chunk.toString());
    child.stdout?.on("data", push);
    child.stderr?.on("data", push);
    const interrupt = () => child.kill("SIGINT");
    process.once("SIGINT", interrupt);

    const finish = (code, signal) => {
      process.removeListener("SIGINT", interrupt);
      const output = panel?.stop();
      panel = undefined;

      if (signal !== null) process.kill(process.pid, signal);
      resolve({ code, output });
    };

    child.on("error", (error) => {
      failure(error.message);
      finish(1, null);
    });
    child.on("close", (code, signal) => finish(code ?? 1, signal));
  });
}
