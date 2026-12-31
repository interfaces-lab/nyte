import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- repo build scripts share scripts/terminal.mjs without making root a package dependency
import { createTerminal, formatBytes, formatDuration } from "../../../scripts/terminal.mjs";
import packageMetadata from "../package.json" with { type: "json" };
import { artifacts } from "./artifacts.mjs";
import { restoreDesktopAssets } from "./assets.mjs";

const desktopRoot = join(import.meta.dirname, "..");

const term = createTerminal();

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
    term.fail("Use --assets <directory> before --package.");
    process.exit(2);
  }

  await restoreDesktopAssets(assets).catch((error) => {
    term.fail(error.message);
    process.exit(1);
  });
}

const turboStream = process.env.TURBO_HASH !== undefined && process.env.TURBO_IS_TUI === undefined;

const live = term.rich && !turboStream;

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
  if (assets === undefined) {
    stages.push(
      { title: "Canvas shell", run: () => pnpm("--dir", "../../packages/canvas", "build") },
      {
        title: "Compile renderer",
        tail: true,
        run: () => pnpm("exec", "vite", "build", "--logLevel", "info"),
      },
    );
  }

  stages.push({ title: "Compile main and preload", run: () => node("scripts/build-main.mjs") });
}

const bundlesCli = process.platform !== "win32";

const serverRoot = join(desktopRoot, "..", "..", "server");

const agentDist = join(desktopRoot, "..", "..", "packages", "agent", "dist");

if (shouldPackage && !compiled && bundlesCli) {
  stages.push(
    {
      title: "Engine",
      tail: true,
      run: () => pnpm("--dir", "../../packages/agent", "build"),
    },
    { title: "nyte terminal app", tail: true, run: () => pnpm("--dir", "../tui", "build") },
    {
      title: "nyte server",
      tail: true,
      run: () => run("sh", ["scripts/build.sh"], { cwd: serverRoot }),
    },
  );
}

const cliFrom = process.env.NYTE_CLI_FROM;

const missing = [
  [join(desktopRoot, "out", "renderer", "index.html"), "pnpm --dir apps/desktop build"],
  [join(desktopRoot, "out", "main", "index.js"), "pnpm --dir apps/desktop build"],
  ...(bundlesCli && cliFrom !== undefined
    ? [
        "nyte",
        "nyte-tui",
        "nyte.version",
        "nyte-agent.cjs",
        "codemode-worker.cjs",
        "grok-build-worker.cjs",
        "quickjs.wasm",
        "extensions",
      ].map((name) => [join(cliFrom, name), `copy it into ${cliFrom}`])
    : []),
  ...(bundlesCli && cliFrom === undefined
    ? [
        [join(desktopRoot, "..", "tui", "dist", "nyte-tui"), "pnpm build:tui"],
        [join(serverRoot, "nyte"), "pnpm build:server"],
        ...[
          "nyte-agent.cjs",
          "codemode-worker.cjs",
          "grok-build-worker.cjs",
          "quickjs.wasm",
          "extensions",
        ].map((name) => [join(agentDist, name), "pnpm --dir packages/agent build"]),
      ]
    : []),
].find(([path]) => compiled && !existsSync(path));

if (missing !== undefined) {
  term.fail(`${relative(process.cwd(), missing[0])} is missing`, {
    next: [{ label: "Build it first", command: missing[1] }],
  });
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

process.stderr.write(
  `${term.bold(`${packageMetadata.name} ${packageMetadata.version}`)} → ${relative(process.cwd(), outputDir) || "."}\n`,
);

const started = performance.now();

const packageStartedAt = Date.now();

for (const [index, stage] of stages.entries()) {
  const step = `${index + 1}/${stages.length}`;

  if (githubActions) process.stderr.write(`::group::${step} ${stage.title}\n`);
  else term.heading(step, stage.title);
  const stageStarted = performance.now();
  const { code, output } = await runStage(stage);
  const elapsed = formatDuration(performance.now() - stageStarted);

  if (githubActions) process.stderr.write("::endgroup::\n");

  if (code !== 0) {
    if (output !== undefined && output.trim() !== "") process.stderr.write(output);
    term.fail(`${stage.title} failed (exit ${code}, ${elapsed})`);
    process.exit(code);
  }

  term.done(`${stage.title} (${elapsed})`);
}

term.done(`Done (${formatDuration(performance.now() - started)})`, [["Output", outputDir]]);

if (shouldPackage) {
  const rows = artifacts(outputDir, packageStartedAt).map(({ name, size }) => [
    name,
    size === undefined ? "" : formatBytes(size),
  ]);
  const nameWidth = Math.max(0, ...rows.map(([name]) => name.length));
  const sizeWidth = Math.max(0, ...rows.map(([, size]) => size.length));

  for (const [name, size] of rows) {
    process.stderr.write(`  ${name.padEnd(nameWidth)}  ${size.padStart(sizeWidth)}\n`);
  }
}

async function runStage(stage, attempt = 1) {
  const usePanel = stage.tail === true;
  const spin = !usePanel && live ? term.spinner(stage.title) : undefined;

  panel = usePanel
    ? live
      ? term.livePanel({ label: stage.title })
      : turboStream
        ? term.lineLog()
        : undefined
    : undefined;

  const result = await stage.run();

  spin?.stop();
  const attempts = stage.attempts ?? 1;

  if (result.code === 0 || attempt === attempts) return result;

  if (result.output !== undefined && result.output.trim() !== "") {
    process.stderr.write(result.output);
  }
  term.note(`${stage.title} failed (attempt ${attempt} of ${attempts}). Trying again.`);

  return runStage(stage, attempt + 1);
}

function hostDesktopFlags() {
  const result = spawnSync(
    process.execPath,
    [join(desktopRoot, "..", "..", "scripts", "release-targets.mjs"), "desktop"],
    { encoding: "utf8" },
  );

  if (result.status !== 0) {
    term.fail(result.stderr.trim());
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
    const capture = panel !== undefined || live;
    const child = spawn(command, commandArgs, {
      cwd: desktopRoot,
      stdio: capture ? ["inherit", "pipe", "pipe"] : "inherit",
      env: { ...process.env, FORCE_COLOR: live ? "1" : process.env.FORCE_COLOR },
      ...options,
    });
    let buffered = "";

    const push = (chunk) => {
      const text = chunk.toString();

      if (panel !== undefined) panel.push(text);
      else buffered += text;
    };

    child.stdout?.on("data", push);
    child.stderr?.on("data", push);
    const interrupt = () => child.kill("SIGINT");
    process.once("SIGINT", interrupt);

    const finish = (code, signal) => {
      process.removeListener("SIGINT", interrupt);
      const output = panel !== undefined ? panel.stop() : capture ? buffered : undefined;

      panel = undefined;

      if (signal !== null) process.kill(process.pid, signal);
      resolve({ code, output });
    };

    child.on("error", (error) => {
      term.fail(error.message);
      finish(1, null);
    });
    child.on("close", (code, signal) => finish(code ?? 1, signal));
  });
}
